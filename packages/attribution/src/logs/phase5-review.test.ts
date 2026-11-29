// Tests for the Phase 5 review findings: the events cache and WAL files, Cursor matching
// (duplicates, short lines, path spelling, SQL filter), OpenCode and Copilot edge cases.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
import { afterAll, describe, expect, it } from 'vitest';
import { copilotCliAdapter } from './copilot-cli.ts';
import { cursorAdapter, repoFilter } from './cursor.ts';
import { cursorLineHash } from './cursor-hash.ts';
import { collectSessionEvents } from './events.ts';
import { matchLines, pathSuffixes, type SessionEvent } from './match.ts';
import { opencodeAdapter } from './opencode.ts';
import { newSqliteDatabase } from './sqlite.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-p5-review-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

async function collect(adapter: AgentAdapter, file: string) {
  const warnings: LogWarning[] = [];
  const events: WriteEvent[] = [];
  for await (const e of adapter.parse(file, (w) => warnings.push(w))) events.push(e);
  return { events, warnings };
}

describe('the session-events cache and SQLite WAL files', () => {
  it('parses a store again when only its -wal file changed', async () => {
    const store = join(work, 'wal-cache.db');
    writeFileSync(store, 'x');
    let parses = 0;
    const adapter: AgentAdapter = {
      id: 'opencode',
      locate: async () => [store],
      parse() {
        parses++;
        return (async function* () {})();
      },
    };
    let text: string | undefined;
    const cache = {
      read: async () => text,
      write: async (t: string) => {
        text = t;
      },
    };
    await collectSessionEvents({ repoRoot: '/repo', adapters: [adapter], cache });
    await collectSessionEvents({ repoRoot: '/repo', adapters: [adapter], cache });
    expect(parses).toBe(1);
    writeFileSync(`${store}-wal`, 'new rows');
    await collectSessionEvents({ repoRoot: '/repo', adapters: [adapter], cache });
    expect(parses).toBe(2);
    appendFileSync(`${store}-wal`, ' and more');
    await collectSessionEvents({ repoRoot: '/repo', adapters: [adapter], cache });
    expect(parses).toBe(3);
  });
});

describe('Cursor matching', () => {
  const event = (path: string, hashed: string[], time = 0): SessionEvent => ({
    agent: 'cursor',
    time,
    hashedLines: true,
    hashPaths: pathSuffixes(path),
    fingerprints: new Set(hashed.map((l) => `cursor-murmur3:${cursorLineHash(path, l)}`)),
  });
  const uncommitted = (n: number) =>
    Array.from({ length: n }, () => ({ commit: '0'.repeat(40), time: 0 }));

  it("does not take a person's copy of a common agent line elsewhere in the file for the agent's", () => {
    const agentLines = ['export function f() {', '  let total = 0;', '  return total + 1;', '}'];
    const lines = [
      ...agentLines,
      '',
      'export function g() {',
      '  let total = 0;',
      '  return 42;',
      '}',
    ];
    const matched = matchLines(lines, uncommitted(lines.length), [event('src/a.ts', agentLines)]);
    expect([...matched.keys()].sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
  });

  it('matches a unique line on its own, and leaves short lines to the same-commit fill', () => {
    const lines = ['const a = 1;', 'const unique = compute();', '}'];
    const origins = [
      { commit: 'h'.repeat(40), time: 1 },
      { commit: 'a'.repeat(40), time: 1 },
      { commit: 'h'.repeat(40), time: 1 },
    ];
    const matched = matchLines(lines, origins, [
      event('src/a.ts', ['const unique = compute();', '}']),
    ]);
    expect([...matched.keys()]).toEqual([1]); // "}" is from another commit: not filled
  });

  it("hashes with the path as Cursor spelled it, including a subfolder root's shorter path", () => {
    const lines = ['export const value = compute();'];
    // Cursor recorded "Src/App.ts" (other case) and naur's file is "src/App.ts".
    expect(
      matchLines(lines, uncommitted(1), [event('Src/App.ts', lines)], { file: 'src/App.ts' }).size,
    ).toBe(1);
    // Cursor's root was a package folder: it hashed "src/App.ts" for naur's "pkg/src/App.ts".
    const fromSubfolder: SessionEvent = {
      ...event('src/App.ts', lines),
      hashPaths: pathSuffixes('pkg/src/App.ts'),
    };
    expect(matchLines(lines, uncommitted(1), [fromSubfolder]).size).toBe(1);
    expect(pathSuffixes('pkg/src/a.ts')).toEqual(['pkg/src/a.ts', 'src/a.ts', 'a.ts']);
  });

  it('filters the shared tracking database to the repository in SQL', async () => {
    const filter = repoFilter('E:/work/my_repo%');
    expect(filter.params).toEqual([
      'E:/work/my!_repo!%/%',
      'E:/work/my!_repo!%\\%',
      'E:\\work\\my!_repo!%/%',
      'E:\\work\\my!_repo!%\\%',
    ]);
    const dir = join(work, 'cursor-shared', 'ai-tracking');
    mkdirSync(dir, { recursive: true });
    const db = await newSqliteDatabase();
    db.run(
      'create table ai_code_hashes(hash text, source text, fileExtension text, fileName text, requestId text, conversationId text, timestamp integer, model text, createdAt integer)',
    );
    for (const [hash, fileName] of [
      ['aaa', 'E:\\work\\repo\\a.ts'],
      ['bbb', 'e:/WORK/repo/b.ts'],
      ['ccc', 'E:\\work\\repo-other\\c.ts'],
      ['ddd', 'E:\\elsewhere\\d.ts'],
    ]) {
      db.run('insert into ai_code_hashes values (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        hash,
        'cli',
        'ts',
        fileName,
        'r',
        'c',
        1000,
        'm',
        0,
      ] as never);
    }
    writeFileSync(join(dir, 'ai-code-tracking.db'), db.export());
    db.close();
    const adapter = cursorAdapter({ cursorHome: join(work, 'cursor-shared') });
    const [store] = await adapter.locate('E:/work/repo');
    const events: WriteEvent[] = [];
    for await (const e of adapter.parse(store as string, () => {}, { repoRoot: 'E:/work/repo' }))
      events.push(e);
    expect(events.flatMap((e) => e.lineHashes?.hashes)).toEqual(['aaa', 'bbb']);
    expect(await adapter.locate('E:/nowhere')).toEqual([]);
  });
});

describe('OpenCode adapter', () => {
  async function store(
    name: string,
    setup: (db: Awaited<ReturnType<typeof newSqliteDatabase>>) => void,
  ) {
    const dir = join(work, name, 'opencode');
    mkdirSync(dir, { recursive: true });
    const db = await newSqliteDatabase();
    setup(db);
    writeFileSync(join(dir, 'opencode.db'), db.export());
    db.close();
    return join(dir, 'opencode.db');
  }
  const v1 = (db: Awaited<ReturnType<typeof newSqliteDatabase>>, parts: unknown[]) => {
    db.run('create table session(id text, directory text)');
    db.run(
      'create table part(id text, message_id text, session_id text, time_created integer, data text)',
    );
    db.run('insert into session values (?, ?)', ['s1', '/repo']);
    parts.forEach((data, i) => {
      db.run('insert into part values (?, ?, ?, ?, ?)', [
        `p${i}`,
        'm',
        's1',
        i,
        JSON.stringify(data),
      ]);
    });
  };
  const tool = (name: string, input: unknown) => ({
    type: 'tool',
    tool: name,
    state: { status: 'completed', input, metadata: {}, time: { end: 1000 } },
  });

  it('counts only new lines for an edit without a recorded diff', async () => {
    const file = await store('oc-nodiff', (db) =>
      v1(db, [
        tool('edit', {
          filePath: '/repo/a.ts',
          oldString: 'const kept = 1;\nconst old = 2;',
          newString: 'const kept = 1;\nconst replaced = 3;',
        }),
      ]),
    );
    const { events } = await collect(opencodeAdapter({ dataDir: join(work, 'oc-nodiff') }), file);
    expect(events[0]?.addedLines).toEqual(['const replaced = 3;']);
    expect(events[0]?.context).toEqual({
      lines: ['const kept = 1;', 'const replaced = 3;'],
      added: [1],
      complete: false,
    });
  });

  it('warns once about tools that may write files but are not read', async () => {
    const file = await store('oc-tools', (db) =>
      v1(db, [
        tool('multiedit', { filePath: '/repo/a.ts' }),
        tool('patch', {}),
        tool('multiedit', {}),
        tool('read', {}),
      ]),
    );
    const { warnings } = await collect(opencodeAdapter({ dataDir: join(work, 'oc-tools') }), file);
    expect(warnings.map((w) => w.message)).toEqual([
      'Not read (format not verified): edits made with the tool(s) multiedit, patch.',
    ]);
  });

  it('reports each store capability, and warns when both layouts are present', async () => {
    const both = await store('oc-both', (db) => {
      v1(db, []);
      db.run('create table session_v2(id text, directory text)');
    });
    const adapter = opencodeAdapter({ dataDir: join(work, 'oc-both') });
    expect(await adapter.capabilityOf?.(both)).toBe('lines');
    expect((await collect(adapter, both)).warnings.map((w) => w.message).join()).toMatch(
      /both layouts/,
    );
    const v2 = await store('oc-v2', (db) =>
      db.run('create table session_v2(id text, directory text)'),
    );
    expect(await opencodeAdapter({ dataDir: join(work, 'oc-v2') }).capabilityOf?.(v2)).toBe(
      'sessions-only',
    );
    expect(await adapter.capabilityOf?.(join(work, 'missing.db'))).toBe('sessions-only');
  });
});

describe('Copilot CLI adapter', () => {
  it('finds a session that moves into the repository later, names it after its folder, and warns about other edit tools', async () => {
    const home = join(work, 'copilot-late');
    const dir = join(home, 'session-state', 'folder-id');
    mkdirSync(dir, { recursive: true });
    const records = [
      { type: 'session.start', timestamp: 't', data: { context: { cwd: '/elsewhere' } } },
      ...Array.from({ length: 30 }, () => ({
        type: 'assistant.turn_start',
        timestamp: 't',
        data: {},
      })),
      { type: 'session.context_changed', timestamp: 't', data: { cwd: '/repo', gitRoot: '/repo' } },
      {
        type: 'tool.execution_start',
        timestamp: '2026-11-30T00:00:01Z',
        data: { toolCallId: 'a', toolName: 'str_replace_editor', arguments: {} },
      },
      {
        type: 'tool.execution_start',
        timestamp: '2026-11-30T00:00:02Z',
        data: {
          toolCallId: 'b',
          toolName: 'apply_patch',
          arguments: '*** Begin Patch\n*** Add File: a.ts\n+export const a = 1;\n*** End Patch',
        },
      },
      {
        type: 'tool.execution_complete',
        timestamp: '2026-11-30T00:00:03Z',
        data: { toolCallId: 'b', success: true },
      },
    ];
    writeFileSync(join(dir, 'events.jsonl'), records.map((r) => JSON.stringify(r)).join('\n'));
    const adapter = copilotCliAdapter({ copilotHome: home });
    const [log] = await adapter.locate('/repo');
    expect(log).toBe(join(dir, 'events.jsonl'));
    const { events, warnings } = await collect(adapter, log as string);
    expect(events.map((e) => [e.sessionId, e.file.replace(/\\/g, '/')])).toEqual([
      ['folder-id', '/repo/a.ts'],
    ]);
    expect(warnings.map((w) => w.message)).toEqual([
      'Not read (format not verified): edits made with the tool(s) str_replace_editor.',
    ]);
  });
});
