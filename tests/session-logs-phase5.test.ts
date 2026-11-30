// Phase 5 acceptance (spec section 22):
// - Each adapter has a real captured fixture and at least 95% accuracy on it.
// - A tool that does not store enough to attribute lines ships as "session detection only".
// Same checks as Phase 4: hand labels, a not-vacuous check without logs, and malformed input.
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type AgentAdapter,
  attributeFiles,
  collectSessionEvents,
  copilotCliAdapter,
  createGitRunner,
  cursorAdapter,
  newSqliteDatabase,
  opencodeAdapter,
} from '@naur/attribution';
import type { LogWarning, WriteEvent } from '@naur/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import expected from '../fixtures/logs/expected-labels.json' with { type: 'json' };
import {
  type LogRepo,
  makeCopilotRepo,
  makeCursorRepo,
  makeOpenCodeRepo,
} from '../fixtures/logs/make-log-repos.ts';

type Tool = 'copilot' | 'opencode' | 'cursor';
const work = mkdtempSync(join(tmpdir(), 'naur-logs-p5-'));
const repos = {} as Record<Tool, LogRepo>;

beforeAll(async () => {
  repos.copilot = await makeCopilotRepo(work);
  repos.opencode = await makeOpenCodeRepo(work);
  repos.cursor = await makeCursorRepo(work);
}, 120_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

const adapterFor = (tool: Tool, home: string): AgentAdapter =>
  tool === 'copilot'
    ? copilotCliAdapter({ copilotHome: home })
    : tool === 'opencode'
      ? opencodeAdapter({ dataDir: home })
      : cursorAdapter({ cursorHome: home });

async function score(tool: Tool, useLogs: boolean) {
  const repo = repos[tool];
  const truth = expected.repos[`${tool}-repo`];
  const warnings: LogWarning[] = [];
  const sessionEvents = useLogs
    ? await collectSessionEvents({
        repoRoot: repo.root,
        adapters: [adapterFor(tool, repo.home)],
        onWarning: (w) => warnings.push(w),
      })
    : undefined;
  const { files } = await attributeFiles({
    git: createGitRunner(repo.root),
    ...(sessionEvents ? { sessionEvents } : {}),
  });
  expect(warnings, tool).toEqual([]);
  let scored = 0;
  let correct = 0;
  const mismatches: string[] = [];
  for (const [file, labels] of Object.entries(truth.files)) {
    const actual = files.get(file);
    expect(actual, `${tool}/${file}`).toHaveLength(labels.length);
    labels.forEach((want, i) => {
      if (want === '-') return;
      scored++;
      const got = actual?.[i];
      const ok =
        want === 'A'
          ? got?.author === 'agent' && got.agent === truth.agent
          : got?.author === 'human';
      if (ok) correct++;
      else
        mismatches.push(
          `${tool}/${file}:${i + 1} want ${want}, got ${got?.author}/${got?.agent ?? '-'} (${got?.source})`,
        );
    });
  }
  return { scored, correct, mismatches };
}

describe.each(['copilot', 'opencode', 'cursor'] as const)('%s adapter', (tool) => {
  it('is at least 95% accurate on its real captured session', async () => {
    const { scored, correct, mismatches } = await score(tool, true);
    console.log(
      `${tool} accuracy: ${correct}/${scored} = ${((100 * correct) / scored).toFixed(1)}%`,
      mismatches,
    );
    expect(scored).toBeGreaterThan(40);
    expect(correct / scored).toBeGreaterThanOrEqual(0.95);
  });

  it('needs its logs: without them the repository scores below 95%', async () => {
    const { scored, correct } = await score(tool, false);
    expect(correct / scored).toBeLessThan(0.95);
  });

  it('finds its store for the repository and nothing for an unrelated one', async () => {
    const adapter = adapterFor(tool, repos[tool].home);
    expect(await adapter.locate(repos[tool].root)).toEqual(repos[tool].logs);
    expect(await adapter.locate(join(work, 'unrelated'))).toEqual([]);
    expect(await adapterFor(tool, join(work, 'no-such-home')).locate(repos[tool].root)).toEqual([]);
  });
});

async function eventsOf(adapter: AgentAdapter, file: string) {
  const warnings: LogWarning[] = [];
  const events: WriteEvent[] = [];
  for await (const event of adapter.parse(file, (w) => warnings.push(w))) events.push(event);
  return { events, warnings };
}

describe('malformed and damaged stores', () => {
  it('copilot: skips bad and truncated lines with a warning and keeps every valid event', async () => {
    const adapter = copilotCliAdapter({ copilotHome: repos.copilot.home });
    const log = repos.copilot.logs[0] as string;
    const clean = await eventsOf(adapter, log);
    expect(clean.events.length).toBeGreaterThan(0);
    const broken = join(work, 'broken-copilot.jsonl');
    const lines = readFileSync(log, 'utf8').trimEnd().split('\n');
    const middle = Math.floor(lines.length / 2);
    writeFileSync(
      broken,
      [
        ...lines.slice(0, middle),
        'this is not json',
        '{"type":"tool.execution_start","data":{"toolName":"apply_patch","arguments":5},"timestamp":"x"}',
        '\u0000\u0001 binary',
        ...lines.slice(middle),
      ].join('\n'),
    );
    appendFileSync(broken, `\n${(lines.at(-1) ?? '').slice(0, 30)}`);
    const result = await eventsOf(adapter, broken);
    expect(result.events).toEqual(clean.events);
    expect(result.warnings.length).toBeGreaterThanOrEqual(3);
    for (const w of result.warnings) expect(w.line).toBeGreaterThan(0);
  });

  for (const tool of ['opencode', 'cursor'] as const) {
    it(`${tool}: warns and yields nothing for a damaged, empty-schema or missing database`, async () => {
      const adapter = adapterFor(tool, repos[tool].home);
      const damaged = join(work, `damaged-${tool}.db`);
      const bytes = readFileSync(repos[tool].logs[0] as string);
      writeFileSync(damaged, bytes.subarray(0, 100)); // cut inside the header
      const cut = await eventsOf(adapter, damaged);
      expect(cut.events).toEqual([]);
      expect(cut.warnings).toHaveLength(1);

      const empty = join(work, `empty-${tool}.db`);
      const db = await newSqliteDatabase();
      db.run('create table unrelated(x)');
      writeFileSync(empty, db.export());
      db.close();
      const schema = await eventsOf(adapter, empty);
      expect(schema.events).toEqual([]);
      expect(schema.warnings).toHaveLength(1);

      const missing = await eventsOf(adapter, join(work, `missing-${tool}.db`));
      expect(missing.events).toEqual([]);
      expect(missing.warnings).toHaveLength(1);
    });

    it(`${tool}: never changes the database it reads`, async () => {
      const copy = join(work, `read-only-${tool}.db`);
      copyFileSync(repos[tool].logs[0] as string, copy);
      const before = readFileSync(copy);
      await eventsOf(adapterFor(tool, repos[tool].home), copy);
      expect(readFileSync(copy).equals(before)).toBe(true);
    });
  }
});

describe('session detection only', () => {
  it('reports each adapter capability', () => {
    expect(copilotCliAdapter().capability).toBe('lines');
    expect(opencodeAdapter().capability).toBe('lines');
    expect(cursorAdapter().capability).toBe('lines');
  });

  it('OpenCode: a newer store (session_v2) is detected, and parsing says it is not read yet', async () => {
    const dir = join(work, 'opencode-v2', 'opencode');
    mkdirSync(dir, { recursive: true });
    const db = await newSqliteDatabase();
    db.run('create table session_v2(id text, directory text)');
    db.run('create table session_part(session_id text, data text)');
    db.run('insert into session_v2 values (?, ?)', ['s1', repos.opencode.root]);
    writeFileSync(join(dir, 'opencode.db'), db.export());
    db.close();
    const adapter = opencodeAdapter({ dataDir: join(work, 'opencode-v2') });
    const found = await adapter.locate(repos.opencode.root);
    expect(found).toHaveLength(1);
    const { events, warnings } = await eventsOf(adapter, found[0] as string);
    expect(events).toEqual([]);
    expect(warnings.map((w) => w.message).join()).toMatch(/session detection only/);
  });
});
