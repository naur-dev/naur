// Phase 4 acceptance (spec section 22):
// 1. At least 95% line-level accuracy against a hand-labelled fixture repo built from the
//    captured sessions (fixtures/logs, labels in fixtures/logs/expected-labels.json).
// 2. Malformed or truncated log lines are skipped with a warning, never a crash.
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
import * as zlib from 'node:zlib';
import {
  type AgentAdapter,
  attributeFiles,
  claudeCodeAdapter,
  codexAdapter,
  collectSessionEvents,
  createGitRunner,
  fileCacheStore,
} from '@naur/attribution';
import type { LogWarning, WriteEvent } from '@naur/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import expected from '../fixtures/logs/expected-labels.json' with { type: 'json' };
import {
  claudeProjectFolder,
  type LogRepo,
  makeClaudeRepo,
  makeCodexRepo,
} from '../fixtures/logs/make-log-repos.ts';

/** Node's zstd encoder (Node 22.15+); the compressed-rollout test is skipped without it. */
const zstdCompress =
  (zlib as { zstdCompressSync?: (b: Buffer) => Buffer }).zstdCompressSync ?? ((b: Buffer) => b);
const hasZstd = typeof (zlib as { zstdCompressSync?: unknown }).zstdCompressSync === 'function';

const work = mkdtempSync(join(tmpdir(), 'naur-logs-'));
let claude: LogRepo;
let codex: LogRepo;

beforeAll(() => {
  claude = makeClaudeRepo(work);
  codex = makeCodexRepo(work);
}, 60_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

const adaptersFor = (repo: LogRepo): AgentAdapter[] =>
  repo === claude
    ? [claudeCodeAdapter({ configDir: repo.home })]
    : [codexAdapter({ codexHome: repo.home })];

async function attribute(repo: LogRepo) {
  const warnings: LogWarning[] = [];
  const sessionEvents = await collectSessionEvents({
    repoRoot: repo.root,
    adapters: adaptersFor(repo),
    onWarning: (w) => warnings.push(w),
  });
  const result = await attributeFiles({ git: createGitRunner(repo.root), sessionEvents });
  return { ...result, warnings };
}

/** Scores one repository's labels against the hand labels (non-blank lines only). */
async function score(name: 'claude-repo' | 'codex-repo', repo: LogRepo, useLogs: boolean) {
  const truth = expected.repos[name];
  const { files, warnings } = useLogs
    ? await attribute(repo)
    : { ...(await attributeFiles({ git: createGitRunner(repo.root) })), warnings: [] };
  expect(warnings, name).toEqual([]);
  let scored = 0;
  let correct = 0;
  const mismatches: string[] = [];
  for (const [file, labels] of Object.entries(truth.files)) {
    const actual = files.get(file);
    expect(actual, `${name}/${file}`).toBeDefined();
    expect(actual).toHaveLength(labels.length);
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
          `${name}/${file}:${i + 1} want ${want}, got ${got?.author}/${got?.agent ?? '-'} (${got?.source})`,
        );
    });
  }
  return { scored, correct, mismatches };
}

describe('line-level accuracy against the hand-labelled fixture repositories', () => {
  it('is at least 95% over every non-blank line of both repositories', async () => {
    const claudeScore = await score('claude-repo', claude, true);
    const codexScore = await score('codex-repo', codex, true);
    const scored = claudeScore.scored + codexScore.scored;
    const correct = claudeScore.correct + codexScore.correct;
    const accuracy = correct / scored;
    console.log(`session-log accuracy: ${correct}/${scored} = ${(accuracy * 100).toFixed(1)}%`, [
      ...claudeScore.mismatches,
      ...codexScore.mismatches,
    ]);
    expect(scored).toBeGreaterThan(100);
    expect(accuracy).toBeGreaterThanOrEqual(0.95);
    // Each repository on its own clears the bar too.
    expect(claudeScore.correct / claudeScore.scored).toBeGreaterThanOrEqual(0.95);
    expect(codexScore.correct / codexScore.scored).toBeGreaterThanOrEqual(0.95);
  });

  it('needs the logs: without them, each repository falls below 95% (the test is not vacuous)', async () => {
    for (const [name, repo] of [
      ['claude-repo', claude],
      ['codex-repo', codex],
    ] as const) {
      const { scored, correct } = await score(name, repo, false);
      expect(correct / scored, name).toBeLessThan(0.95);
    }
  });

  it('gives the same labels on a second run that reads every file from the cache', async () => {
    const sessionEvents = await collectSessionEvents({
      repoRoot: claude.root,
      adapters: adaptersFor(claude),
    });
    const store = fileCacheStore(claude.root);
    const first = await attributeFiles({
      git: createGitRunner(claude.root),
      sessionEvents,
      cache: store,
    });
    const second = await attributeFiles({
      git: createGitRunner(claude.root),
      sessionEvents,
      cache: store,
    });
    expect(second.stats.computed).toBe(0);
    expect(second.files).toEqual(first.files);
    expect(second.files.get('src/stats.ts')?.[1]?.source).toBe('session-log');
    rmSync(join(claude.root, '.naur'), { recursive: true, force: true });
  });

  it('labels log-matched lines high confidence, from the session log', async () => {
    const { files } = await attribute(claude);
    const stats = files.get('src/stats.ts') ?? [];
    // Committed without a trailer: only the log can say an agent wrote it.
    expect(stats[1]).toMatchObject({
      author: 'agent',
      agent: 'claude-code',
      confidence: 'high',
      source: 'session-log',
    });
    const codexFiles = (await attribute(codex)).files;
    // Committed with the Codex trailer, and in the log: both agree, high confidence.
    expect(codexFiles.get('src/stats.ts')?.[0]).toMatchObject({
      agent: 'codex',
      confidence: 'high',
      source: 'session-log',
    });
  });

  it('keeps an agent line when a person edits the line next to it', async () => {
    const { files } = await attribute(claude);
    const math = files.get('src/math.ts') ?? [];
    expect(math[10]).toMatchObject({ author: 'human' }); // line 11, edited by a person
    expect(math[11]).toMatchObject({ author: 'agent', agent: 'claude-code' }); // line 12
  });

  it('labels nothing from logs when the session-logs source is turned off', async () => {
    const sessionEvents = await collectSessionEvents({
      repoRoot: claude.root,
      adapters: adaptersFor(claude),
    });
    const { files } = await attributeFiles({
      git: createGitRunner(claude.root),
      sessionEvents,
      sources: ['manual', 'trailers', 'bot-authors'],
    });
    expect(files.get('src/stats.ts')?.every((l) => l.source === 'default')).toBe(true);
  });

  it('does not match an event that happened after the line was committed (plus tolerance)', async () => {
    const sessionEvents = await collectSessionEvents({
      repoRoot: claude.root,
      adapters: adaptersFor(claude),
    });
    const shifted = new Map(
      [...sessionEvents].map(([file, events]) => [
        file,
        events.map((e) => ({ ...e, time: e.time + 24 * 3600 * 1000 })),
      ]),
    );
    const { files } = await attributeFiles({
      git: createGitRunner(claude.root),
      sessionEvents: shifted,
    });
    // A day later than the commit is outside the 10-minute tolerance: no match.
    expect(files.get('src/stats.ts')?.[1]?.source).toBe('default');
    // With a tolerance of two days it matches again.
    const lenient = await attributeFiles({
      git: createGitRunner(claude.root),
      sessionEvents: shifted,
      toleranceMinutes: 2 * 24 * 60,
    });
    expect(lenient.files.get('src/stats.ts')?.[1]?.source).toBe('session-log');
  });
});

describe('locating logs', () => {
  it('finds Claude Code sessions started in the repository, a parent folder, or a subfolder', async () => {
    const home = join(work, 'claude-locate');
    const log = readFileSync(claude.logs[0] as string, 'utf8');
    const place = (cwd: string, name: string) => {
      const dir = join(home, 'projects', claudeProjectFolder(cwd));
      mkdirSync(dir, { recursive: true });
      const escaped = JSON.stringify(cwd).slice(1, -1);
      const original = JSON.stringify(claude.root).slice(1, -1);
      writeFileSync(
        join(dir, `${name}.jsonl`),
        log.replaceAll(`"cwd":"${original}"`, `"cwd":"${escaped}"`),
      );
      return join(dir, `${name}.jsonl`);
    };
    const inRepo = place(claude.root, 'in-repo');
    const parent = place(work, 'parent');
    const child = place(join(claude.root, 'src'), 'child');
    place(join(work, 'elsewhere'), 'elsewhere');
    place(`${claude.root}-sibling`, 'sibling');
    const found = await claudeCodeAdapter({ configDir: home }).locate(claude.root);
    expect([...found].sort()).toEqual([inRepo, parent, child].sort());
  });

  it.runIf(hasZstd)(
    'finds Codex rollouts by their session cwd, including zstd-compressed ones',
    async () => {
      const home = join(work, 'codex-locate');
      const day = join(home, 'sessions', '2026', '11', '30');
      mkdirSync(day, { recursive: true });
      const plain = join(day, 'rollout-plain.jsonl');
      copyFileSync(codex.logs[0] as string, plain);
      // Recent Codex versions compress older rollouts (rollout-*.jsonl.zst).
      const compressed = join(home, 'archived_sessions', 'rollout-old.jsonl.zst');
      mkdirSync(join(home, 'archived_sessions'), { recursive: true });
      writeFileSync(compressed, zstdCompress(readFileSync(codex.logs[0] as string)));
      const adapter = codexAdapter({ codexHome: home });
      expect([...(await adapter.locate(codex.root))].sort()).toEqual([compressed, plain].sort());
      const events = async (file: string) => {
        const out: WriteEvent[] = [];
        for await (const e of adapter.parse(file)) out.push(e);
        return out;
      };
      expect(await events(compressed)).toEqual(await events(plain));

      const found = await codexAdapter({ codexHome: codex.home }).locate(codex.root);
      expect([...found].sort()).toEqual([...codex.logs].sort());
      expect(await codexAdapter({ codexHome: codex.home }).locate(claude.root)).toEqual([]);
      expect(
        await codexAdapter({ codexHome: join(work, 'no-such-home') }).locate(codex.root),
      ).toEqual([]);
    },
  );
});

describe('malformed and truncated logs', () => {
  async function eventsOf(adapter: AgentAdapter, file: string) {
    const warnings: LogWarning[] = [];
    const events: WriteEvent[] = [];
    for await (const event of adapter.parse(file, (w) => warnings.push(w))) events.push(event);
    return { events, warnings };
  }

  for (const [agent, pick] of [
    [
      'claude-code',
      () => ({
        adapter: claudeCodeAdapter({ configDir: claude.home }),
        log: claude.logs[0] as string,
      }),
    ],
    [
      'codex',
      () => ({ adapter: codexAdapter({ codexHome: codex.home }), log: codex.logs[0] as string }),
    ],
  ] as const) {
    it(`${agent}: skips bad lines with a warning and keeps every valid event`, async () => {
      const { adapter, log } = pick();
      const clean = await eventsOf(adapter, log);
      expect(clean.warnings).toEqual([]);
      expect(clean.events.length).toBeGreaterThan(0);

      const broken = join(work, `broken-${agent}.jsonl`);
      const lines = readFileSync(log, 'utf8').trimEnd().split('\n');
      const middle = Math.floor(lines.length / 2);
      writeFileSync(
        broken,
        [
          ...lines.slice(0, middle),
          'this is not json',
          '{"type":"assistant","message":5,"timestamp":12}',
          '{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"FileChange","changes":7}}}',
          '\u0000\u0001\u0002 binary',
          ...lines.slice(middle),
        ].join('\n'),
      );
      // A truncated last line, as when the agent is still writing.
      appendFileSync(broken, `\n${(lines.at(-1) ?? '').slice(0, 40)}`);
      const result = await eventsOf(adapter, broken);
      expect(result.events).toEqual(clean.events);
      expect(result.warnings.length).toBeGreaterThanOrEqual(3);
      for (const w of result.warnings) {
        expect(w.file).toBe(broken);
        expect(w.line).toBeGreaterThan(0);
        expect(w.message).not.toBe('');
      }
    });
  }

  it('warns about an unreadable or empty log and carries on', async () => {
    const empty = join(work, 'empty.jsonl');
    writeFileSync(empty, '');
    const missing = join(work, 'missing.jsonl');
    const adapter = claudeCodeAdapter({ configDir: claude.home });
    expect((await eventsOf(adapter, empty)).events).toEqual([]);
    const gone = await eventsOf(adapter, missing);
    expect(gone.events).toEqual([]);
    expect(gone.warnings).toHaveLength(1);
  });

  it('never writes to a log it reads', async () => {
    const copy = join(work, 'read-only-check.jsonl');
    copyFileSync(claude.logs[0] as string, copy);
    const before = readFileSync(copy);
    await eventsOf(claudeCodeAdapter({ configDir: claude.home }), copy);
    expect(readFileSync(copy).equals(before)).toBe(true);
  });
});
