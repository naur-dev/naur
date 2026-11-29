import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
import { afterAll, describe, expect, it } from 'vitest';
import { copilotCliAdapter } from './copilot-cli.ts';
import { cursorAdapter } from './cursor.ts';
import { cursorLineHash } from './cursor-hash.ts';
import { matchLines } from './match.ts';
import { opencodeAdapter } from './opencode.ts';
import { newSqliteDatabase } from './sqlite.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-p5-unit-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

async function collect(adapter: AgentAdapter, file: string) {
  const warnings: LogWarning[] = [];
  const events: WriteEvent[] = [];
  for await (const e of adapter.parse(file, (w) => warnings.push(w))) events.push(e);
  return { events, warnings };
}

const patch = (path: string, line: string) =>
  `*** Begin Patch\n*** Add File: ${path}\n+${line}\n*** End Patch`;

describe('Copilot CLI adapter', () => {
  const home = join(work, 'copilot-home');
  const write = (session: string, records: unknown[]) => {
    const dir = join(home, 'session-state', session);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'events.jsonl'), records.map((r) => JSON.stringify(r)).join('\n'));
    return join(dir, 'events.jsonl');
  };
  const at = (s: number) => `2026-11-30T00:00:0${s}Z`;

  it('keeps only successful apply_patch calls and resolves paths against the latest cwd', async () => {
    const file = write('s1', [
      {
        type: 'session.start',
        timestamp: at(0),
        data: { sessionId: 'S', context: { cwd: '/old' } },
      },
      {
        type: 'session.context_changed',
        timestamp: at(1),
        data: { cwd: '/repo', gitRoot: '/repo' },
      },
      {
        type: 'tool.execution_start',
        timestamp: at(2),
        data: {
          toolCallId: 'a',
          toolName: 'apply_patch',
          arguments: patch('src/ok.ts', 'export const ok = 1;'),
        },
      },
      {
        type: 'tool.execution_complete',
        timestamp: at(3),
        data: { toolCallId: 'a', success: true },
      },
      {
        type: 'tool.execution_start',
        timestamp: at(4),
        data: {
          toolCallId: 'b',
          toolName: 'apply_patch',
          arguments: patch('/repo/failed.ts', 'export const no = 1;'),
        },
      },
      {
        type: 'tool.execution_complete',
        timestamp: at(5),
        data: { toolCallId: 'b', success: false },
      },
      {
        type: 'tool.execution_start',
        timestamp: at(6),
        data: { toolCallId: 'c', toolName: 'view', arguments: { path: '/repo/x' } },
      },
      {
        type: 'tool.execution_complete',
        timestamp: at(7),
        data: { toolCallId: 'c', success: true },
      },
      {
        type: 'tool.execution_start',
        timestamp: at(8),
        data: {
          toolCallId: 'd',
          toolName: 'apply_patch',
          arguments: patch('/repo/unfinished.ts', 'export const later = 1;'),
        },
      },
    ]);
    const { events, warnings } = await collect(copilotCliAdapter({ copilotHome: home }), file);
    expect(warnings).toEqual([]);
    expect(events.map((e) => [e.file.replace(/\\/g, '/'), e.sessionId, e.timestamp])).toEqual([
      ['/repo/src/ok.ts', 'S', at(3)],
    ]);
    expect(await copilotCliAdapter({ copilotHome: home }).locate('/repo')).toEqual([file]);
  });
});

describe('OpenCode adapter', () => {
  async function store(name: string, parts: unknown[], directory = '/repo') {
    const dir = join(work, name, 'opencode');
    mkdirSync(dir, { recursive: true });
    const db = await newSqliteDatabase();
    db.run('create table session(id text, directory text)');
    db.run(
      'create table part(id text, message_id text, session_id text, time_created integer, data text)',
    );
    db.run('insert into session values (?, ?)', ['s1', directory]);
    parts.forEach((data, i) => {
      db.run('insert into part values (?, ?, ?, ?, ?)', [
        `p${i}`,
        'm1',
        's1',
        i,
        typeof data === 'string' ? data : JSON.stringify(data),
      ]);
    });
    writeFileSync(join(dir, 'opencode.db'), db.export());
    db.close();
    return join(dir, 'opencode.db');
  }
  const tool = (name: string, status: string, input: unknown, metadata: unknown = {}) => ({
    type: 'tool',
    tool: name,
    callID: 'c',
    state: { status, input, metadata, time: { start: 1_000, end: 2_000 } },
  });

  it('reads writes and edits, skips unfinished calls and other tools, and warns about bad JSON', async () => {
    const file = await store('opencode-edge', [
      tool('write', 'completed', { filePath: 'src/new.ts', content: 'export const n = 1;\n' }),
      tool('edit', 'completed', {
        filePath: '/repo/a.ts',
        oldString: 'old',
        newString: 'export const edited = 2;',
      }),
      tool('edit', 'error', { filePath: '/repo/b.ts', oldString: 'x', newString: 'y' }),
      tool('bash', 'completed', { command: 'echo hi' }),
      { type: 'text', text: 'a message' },
      '{not json',
    ]);
    const { events, warnings } = await collect(
      opencodeAdapter({ dataDir: join(work, 'opencode-edge') }),
      file,
    );
    expect(events.map((e) => [e.file.replace(/\\/g, '/'), e.addedLines, e.timestamp])).toEqual([
      ['/repo/src/new.ts', ['export const n = 1;'], '1970-01-01T00:00:02.000Z'],
      ['/repo/a.ts', ['export const edited = 2;'], '1970-01-01T00:00:02.000Z'],
    ]);
    expect(warnings.map((w) => w.message)).toEqual([
      'Skipped a part whose data is not valid JSON.',
    ]);
  });

  it('is not found for a repository its sessions do not touch', async () => {
    await store('opencode-other', [], '/elsewhere');
    expect(
      await opencodeAdapter({ dataDir: join(work, 'opencode-other') }).locate('/repo'),
    ).toEqual([]);
  });
});

describe('Cursor adapter', () => {
  it('groups hashes by file and write, and skips rows with missing fields', async () => {
    const dir = join(work, 'cursor-home', 'ai-tracking');
    mkdirSync(dir, { recursive: true });
    const db = await newSqliteDatabase();
    db.run(
      'create table ai_code_hashes(hash text, source text, fileExtension text, fileName text, requestId text, conversationId text, timestamp integer, model text, createdAt integer)',
    );
    const row = (hash: unknown, fileName: unknown, request: string, time: unknown) =>
      db.run('insert into ai_code_hashes values (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        hash,
        'cli',
        'ts',
        fileName,
        request,
        'conv',
        time,
        'default',
        0,
      ] as never);
    row('aaa', '/repo/a.ts', 'r1', 1000);
    row('bbb', '/repo/a.ts', 'r1', 1000);
    row('ccc', '/repo/a.ts', 'r2', 2000);
    row('ddd', '/repo/b.ts', 'r1', 1000);
    row(null, '/repo/a.ts', 'r1', 1000);
    row('eee', null, 'r1', 1000);
    writeFileSync(join(dir, 'ai-code-tracking.db'), db.export());
    db.close();
    const adapter = cursorAdapter({ cursorHome: join(work, 'cursor-home') });
    const [store] = await adapter.locate('/repo');
    const { events, warnings } = await collect(adapter, store as string);
    expect(warnings).toEqual([]);
    expect(events.map((e) => [e.file, e.lineHashes?.hashes, e.timestamp])).toEqual([
      ['/repo/a.ts', ['aaa', 'bbb'], '1970-01-01T00:00:01.000Z'],
      ['/repo/a.ts', ['ccc'], '1970-01-01T00:00:02.000Z'],
      ['/repo/b.ts', ['ddd'], '1970-01-01T00:00:01.000Z'],
    ]);
    expect(await adapter.locate('/elsewhere')).toEqual([]);
  });

  it('matches current lines by Cursor hash only when the file is known', () => {
    const lines = ['export const a = 1;', '}'];
    const event = {
      agent: 'cursor' as const,
      time: 0,
      hashedLines: true,
      fingerprints: new Set(lines.map((l) => `cursor-murmur3:${cursorLineHash('src/a.ts', l)}`)),
    };
    const origins = lines.map(() => ({ commit: '0'.repeat(40), time: 0 }));
    expect([...matchLines(lines, origins, [event], { file: 'src/a.ts' }).keys()]).toEqual([0, 1]);
    expect(matchLines(lines, origins, [event]).size).toBe(0);
    expect(matchLines(lines, origins, [event], { file: 'src/other.ts' }).size).toBe(0);
  });
});
