// Tests for the Phase 4 review findings: legacy Codex patches, rename and status handling,
// BOMs, Claude replace_all and subagent folders, the events cache, and case-insensitive lookup.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
import { afterAll, describe, expect, it } from 'vitest';
import { eventLookup } from '../attribute.ts';
import { claudeCodeAdapter } from './claude-code.ts';
import { codexAdapter, parseApplyPatch, parseUnifiedDiff } from './codex.ts';
import { collectSessionEvents, sessionEventsCacheStore } from './events.ts';
import { readJsonl } from './jsonl.ts';
import type { SessionEvent } from './match.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-logs-review-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const writeJsonl = (name: string, records: unknown[], prefix = '') => {
  const file = join(work, name);
  writeFileSync(file, prefix + records.map((r) => JSON.stringify(r)).join('\n'));
  return file;
};

async function collect(adapter: AgentAdapter, file: string) {
  const warnings: LogWarning[] = [];
  const events: WriteEvent[] = [];
  for await (const e of adapter.parse(file, (w) => warnings.push(w))) events.push(e);
  return { events, warnings };
}

const meta = (cwd: string) => ({
  timestamp: '2026-11-30T00:00:00Z',
  type: 'session_meta',
  payload: { id: 'session-1', cwd },
});

describe('Codex adapter', () => {
  it('keeps "+++" and "---" lines inside a hunk', () => {
    expect(
      parseUnifiedDiff(
        '--- a/x\n+++ b/x\n@@ -1 +1,2 @@\n a = 1;\n+++i;\n+--- a front matter rule\n',
      ),
    ).toEqual([{ lines: ['a = 1;', '++i;', '--- a front matter rule'], added: [1, 2] }]);
  });

  it('parses apply_patch text: added files, updates with hunks and renames, deletions', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: src/new.ts',
      '+export const created = true;',
      '+export const second = 2;',
      '*** Update File: src/old.ts',
      '*** Move to: src/renamed.ts',
      '@@ function f() {',
      ' const kept = 1;',
      '-const gone = 2;',
      '+const added = 3;',
      '*** End of File',
      '*** Delete File: src/dead.ts',
      '*** End Patch',
    ].join('\n');
    expect(parseApplyPatch(patch)).toEqual([
      {
        path: 'src/new.ts',
        kind: 'add',
        hunks: [
          { lines: ['export const created = true;', 'export const second = 2;'], added: [0, 1] },
        ],
      },
      {
        path: 'src/old.ts',
        moveTo: 'src/renamed.ts',
        kind: 'update',
        hunks: [{ lines: ['const kept = 1;', 'const added = 3;'], added: [1] }],
      },
      { path: 'src/dead.ts', kind: 'delete', hunks: [] },
    ]);
    expect(parseApplyPatch('no patch here')).toEqual([]);
  });

  it('reads edits from apply_patch calls in old rollouts (Codex 0.61 to 0.70), resolving paths against cwd', async () => {
    const file = writeJsonl('legacy.jsonl', [
      meta('/repo'),
      {
        timestamp: '2026-11-30T00:00:05Z',
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          status: 'completed',
          call_id: 'call_1',
          name: 'apply_patch',
          input:
            '*** Begin Patch\n*** Add File: src/a.ts\n+export const legacy = true;\n*** End Patch',
        },
      },
    ]);
    const { events } = await collect(codexAdapter({ codexHome: work }), file);
    expect(events).toHaveLength(1);
    expect(events[0]?.file.replace(/\\/g, '/')).toBe('/repo/src/a.ts');
    expect(events[0]?.addedLines).toEqual(['export const legacy = true;']);
  });

  it('uses FileChange items only, when a rollout has them, so no edit counts twice', async () => {
    const patch =
      '*** Begin Patch\n*** Add File: /repo/a.ts\n+export const one = 1;\n*** End Patch';
    const file = writeJsonl('both.jsonl', [
      meta('/repo'),
      {
        timestamp: '2026-11-30T00:00:05Z',
        type: 'response_item',
        payload: { type: 'custom_tool_call', call_id: 'c', name: 'apply_patch', input: patch },
      },
      {
        timestamp: '2026-11-30T00:00:06Z',
        type: 'event_msg',
        payload: {
          type: 'item_completed',
          item: {
            type: 'FileChange',
            status: 'completed',
            changes: { '/repo/a.ts': { type: 'add', content: 'export const one = 1;\n' } },
          },
        },
      },
    ]);
    const { events } = await collect(codexAdapter({ codexHome: work }), file);
    expect(events).toHaveLength(1);
    expect(events[0]?.timestamp).toBe('2026-11-30T00:00:06Z');
  });

  it('follows renames, skips failed changes and deletions, and reads a log that starts with a BOM', async () => {
    const change = (status: string, changes: unknown) => ({
      timestamp: '2026-11-30T00:00:05Z',
      type: 'event_msg',
      payload: { type: 'item_completed', item: { type: 'FileChange', status, changes } },
    });
    const file = writeJsonl(
      'renames.jsonl',
      [
        meta('/repo'),
        change('completed', {
          'src/old.ts': {
            type: 'update',
            unified_diff: '@@ -1 +1,2 @@\n kept line here\n+added line here\n',
            move_path: 'src/new.ts',
          },
          'src/gone.ts': { type: 'delete' },
        }),
        change('failed', { '/repo/x.ts': { type: 'add', content: 'export const failed = 1;\n' } }),
      ],
      '﻿',
    );
    const { events, warnings } = await collect(codexAdapter({ codexHome: work }), file);
    expect(warnings).toEqual([]);
    expect(events.map((e) => e.file.replace(/\\/g, '/'))).toEqual(['/repo/src/new.ts']);
  });
});

describe('Claude Code adapter', () => {
  const call = (id: string, name: string, input: unknown) => ({
    type: 'assistant',
    timestamp: '2026-11-30T00:00:00Z',
    sessionId: 's',
    cwd: '/repo',
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  });
  const result = (id: string, toolUseResult: unknown) => ({
    type: 'user',
    timestamp: '2026-11-30T00:00:05Z',
    sessionId: 's',
    cwd: '/repo',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id }] },
    toolUseResult,
  });

  it('applies replace_all to every occurrence and treats Write over a file as the new whole file', async () => {
    const file = writeJsonl('replace-all.jsonl', [
      call('t1', 'Edit', {
        file_path: '/repo/a.ts',
        old_string: 'oldName',
        new_string: 'newName',
        replace_all: true,
      }),
      result('t1', { originalFile: 'const oldName = 1;\nuse(oldName);\nkeep();\n' }),
      call('t2', 'Write', { file_path: '/repo/b.ts', content: 'export const whole = 1;\n' }),
      result('t2', { type: 'update', originalFile: 'export const before = 0;\n' }),
      call('t3', 'NotebookEdit', { notebook_path: '/repo/n.ipynb', new_source: 'x = 1' }),
      result('t3', {}),
    ]);
    const { events } = await collect(claudeCodeAdapter({ configDir: work }), file);
    expect(events.map((e) => e.file)).toEqual(['/repo/a.ts', '/repo/b.ts']);
    expect(events[0]?.addedLines).toEqual(['const newName = 1;', 'use(newName);']);
    expect(events[1]?.context?.complete).toBe(true);
  });

  it('finds subagent logs in subfolders of a project folder', async () => {
    const home = join(work, 'claude-subagents');
    const project = join(home, 'projects', '-repo');
    mkdirSync(join(project, 'session-1', 'subagents'), { recursive: true });
    const record = JSON.stringify({ type: 'user', cwd: '/repo', message: { content: 'hi' } });
    writeFileSync(join(project, 'session-1.jsonl'), record);
    writeFileSync(join(project, 'session-1', 'subagents', 'agent-1.jsonl'), record);
    const found = await claudeCodeAdapter({ configDir: home }).locate('/repo');
    expect(found.map((f) => f.slice(project.length).replace(/\\/g, '/')).sort()).toEqual([
      '/session-1.jsonl',
      '/session-1/subagents/agent-1.jsonl',
    ]);
  });
});

describe('the session-events cache', () => {
  const adapter = (counter: { parses: number }, log: string): AgentAdapter => ({
    id: 'codex',
    locate: async () => [log],
    async *parse() {
      counter.parses++;
      yield {
        agent: 'codex',
        sessionId: 's',
        timestamp: '2026-11-30T00:00:00Z',
        file: '/repo/a.ts',
        kind: 'write',
        addedLines: ['export const a = 1;'],
      };
    },
  });

  it('is written to .naur/cache, reused, and rebuilt for another algorithm version', async () => {
    const root = join(work, 'cache-repo');
    const store = sessionEventsCacheStore(root);
    expect(await store.read()).toBeUndefined();
    const log = join(work, 'cached.jsonl');
    writeFileSync(log, 'x');
    const counter = { parses: 0 };
    await collectSessionEvents({
      repoRoot: '/repo',
      adapters: [adapter(counter, log)],
      cache: store,
    });
    await collectSessionEvents({
      repoRoot: '/repo',
      adapters: [adapter(counter, log)],
      cache: store,
    });
    expect(counter.parses).toBe(1);
    const text = (await store.read()) as string;
    expect(JSON.parse(text).algorithm).toBeTypeOf('number');
    await store.write(text.replace(/"algorithm": \d+/, '"algorithm": 0'));
    await collectSessionEvents({
      repoRoot: '/repo',
      adapters: [adapter(counter, log)],
      cache: store,
    });
    expect(counter.parses).toBe(2);
  });

  it('warns and carries on when the cache cannot be read or written', async () => {
    const log = join(work, 'cached-2.jsonl');
    writeFileSync(log, 'x');
    const warnings: LogWarning[] = [];
    const broken = {
      read: async () => {
        throw new Error('EACCES');
      },
      write: async () => {
        throw new Error('EROFS');
      },
    };
    const index = await collectSessionEvents({
      repoRoot: '/repo',
      adapters: [adapter({ parses: 0 }, log)],
      cache: broken,
      onWarning: (w) => warnings.push(w),
    });
    expect([...index.keys()]).toEqual(['a.ts']);
    expect(warnings.map((w) => w.message)).toEqual([
      'Could not read the cache: Error: EACCES',
      'Could not write the cache: Error: EROFS',
    ]);
  });
});

describe('looking up events for a file', () => {
  const event: SessionEvent = { agent: 'codex', time: 1, fingerprints: new Set() };
  const index = new Map([['Src/App.ts', [event]]]);

  it('ignores case on Windows and macOS only', () => {
    expect(eventLookup(index, 'win32')('src/App.ts')).toEqual([event]);
    expect(eventLookup(index, 'darwin')('SRC/app.TS')).toEqual([event]);
    expect(eventLookup(index, 'linux')('src/App.ts')).toBeUndefined();
    expect(eventLookup(index, 'linux')('Src/App.ts')).toEqual([event]);
    expect(eventLookup(undefined)('a.ts')).toBeUndefined();
  });
});

describe('reading JSONL', () => {
  it('strips a byte order mark before the first record', async () => {
    const file = writeJsonl('bom.jsonl', [{ a: 1 }], '﻿');
    const records = [];
    for await (const r of readJsonl(file)) records.push(r);
    expect(records).toEqual([{ line: 1, value: { a: 1 } }]);
  });
});
