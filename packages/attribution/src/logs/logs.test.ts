import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
import { afterAll, describe, expect, it } from 'vitest';
import type { CacheStore } from '../cache.ts';
import { adaptersFor } from './adapters.ts';
import { claudeCodeAdapter } from './claude-code.ts';
import { parseUnifiedDiff } from './codex.ts';
import { addedLineIndexes, splitText } from './diff.ts';
import { collectSessionEvents } from './events.ts';
import { eventFingerprints, lineFingerprints, normaliseLine } from './fingerprint.ts';
import { readJsonl } from './jsonl.ts';
import { matchLines, type SessionEvent } from './match.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-logs-unit-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('line diff', () => {
  it('splits text like git counts lines', () => {
    expect(splitText('')).toEqual([]);
    expect(splitText('a\nb\n')).toEqual(['a', 'b']);
    expect(splitText('a\r\nb')).toEqual(['a', 'b']);
    expect(splitText('\n')).toEqual(['']);
  });

  it('finds added lines with a prefix/suffix-trimmed LCS', () => {
    expect(addedLineIndexes(['a', 'b', 'c'], ['a', 'x', 'b', 'c'])).toEqual([1]);
    expect(addedLineIndexes(['a', 'b', 'c'], ['a', 'B', 'c'])).toEqual([1]);
    expect(addedLineIndexes([], ['x', 'y'])).toEqual([0, 1]);
    expect(addedLineIndexes(['a', 'b'], ['a', 'b'])).toEqual([]);
    expect(addedLineIndexes(['a', 'b', 'c', 'd'], ['d', 'a', 'b', 'c'])).toEqual([0]);
    expect(addedLineIndexes(['x', 'a', 'y'], ['p', 'a', 'q'])).toEqual([0, 2]);
  });
});

describe('fingerprints (spec section 6.3)', () => {
  it('drops blank and short lines and trims whitespace', () => {
    expect(normaliseLine('  }  ')).toBeUndefined();
    expect(normaliseLine('   ')).toBeUndefined();
    expect(normaliseLine('a b c')).toBeUndefined(); // 3 non-space characters
    expect(normaliseLine('  return x;\r')).toBe('return x;');
  });

  it('includes neighbours, so a common line matches only in its context', () => {
    const a = lineFingerprints(['function f() {', '  return result;', '}', 'const one = 1;']);
    const b = lineFingerprints(['function g() {', '  return result;', '}', 'const one = 1;']);
    // Same line, different previous line: only the (current + next) pair is shared.
    const shared = (a[1] ?? []).filter((p) => (b[1] ?? []).includes(p));
    expect(shared).toHaveLength(1);
    expect(a[2]).toBeUndefined();
  });

  it('leaves out unknown neighbours of a hunk and uses only added lines of an event', () => {
    const hunk: WriteEvent = {
      agent: 'codex',
      sessionId: 's',
      timestamp: '2026-11-30T00:00:00Z',
      file: '/r/a.ts',
      kind: 'patch',
      addedLines: ['const added = 1;'],
      context: { lines: ['const before = 0;', 'const added = 1;'], added: [1], complete: false },
    };
    // previous neighbour known, next unknown: one pair fingerprint, plus one of the line alone.
    expect(eventFingerprints(hunk).size).toBe(2);
    const bare: WriteEvent = { ...hunk, addedLines: ['const a = 1;', 'const b = 2;'] };
    delete bare.context;
    expect(eventFingerprints(bare).size).toBe(4);
  });
});

describe('matching lines to events', () => {
  const lines = ['export function f() {', '  const x = compute();', '  return x * 2;', '}', ''];
  const event = (time: number, agent: SessionEvent['agent'] = 'claude-code'): SessionEvent => ({
    agent,
    time,
    fingerprints: new Set(lineFingerprints(lines).flatMap((p) => p ?? [])),
  });
  const committed = (time: number) => lines.map(() => ({ commit: 'c'.repeat(40), time }));

  it('matches an event at or before the commit time plus tolerance', () => {
    const commitTime = 1_000_000;
    expect(
      matchLines(lines, committed(commitTime), [event(commitTime * 1000 + 9 * 60_000)]).size,
    ).toBe(4);
    expect(
      matchLines(lines, committed(commitTime), [event(commitTime * 1000 + 11 * 60_000)]).size,
    ).toBe(0);
    expect(
      matchLines(lines, committed(commitTime), [event(commitTime * 1000 + 11 * 60_000)], {
        toleranceMinutes: 20,
      }).size,
    ).toBe(4);
  });

  it('matches uncommitted lines whenever the event happened', () => {
    const uncommitted = lines.map(() => ({ commit: '0'.repeat(40), time: 0 }));
    expect(matchLines(lines, uncommitted, [event(Date.now() + 1e9)]).size).toBe(4);
  });

  it('takes the earliest matching event', () => {
    const matched = matchLines(
      lines,
      committed(0).map((o) => ({ ...o, time: 0 })),
      [event(200, 'codex'), event(100, 'claude-code')],
    );
    expect(matched.get(1)).toBe('claude-code');
  });

  it('fills a short line only from a matched neighbour of the same commit', () => {
    const origins = committed(0).map((o) => ({ ...o, time: 0 }));
    const other = { commit: 'd'.repeat(40), time: 0 };
    expect(matchLines(lines, origins, [event(1)]).get(3)).toBe('claude-code');
    expect(
      matchLines(lines, [...origins.slice(0, 3), other, origins[4] as never], [event(1)]).has(3),
    ).toBe(false);
    expect(matchLines(lines, origins, [event(1)]).has(4)).toBe(false); // blank lines stay as they are
  });

  it('does not match a line a person changed', () => {
    const edited = [...lines];
    edited[1] = '  const x = computeDifferently();';
    const matched = matchLines(
      edited,
      committed(0).map((o) => ({ ...o, time: 0 })),
      [event(1)],
    );
    expect(matched.has(1)).toBe(false);
    expect(matched.has(2)).toBe(true); // its neighbour keeps the agent through the pair fingerprint
  });
});

describe('unified diffs (Codex update changes)', () => {
  it('keeps context and added lines per hunk, and drops removed lines', () => {
    const diff = [
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,3 +1,3 @@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      ' const c = 4;',
      '@@ -10,2 +10,2 @@',
      ' const x = 1;',
      '-const y = 2;',
      '\\ No newline at end of file',
      '@@ -20,1 +20,2 @@',
      ' const p = 1;',
      '+',
      '+const q = 2;',
    ].join('\n');
    expect(parseUnifiedDiff(diff)).toEqual([
      { lines: ['const a = 1;', 'const b = 3;', 'const c = 4;'], added: [1] },
      { lines: ['const p = 1;', '', 'const q = 2;'], added: [1, 2] },
    ]);
  });
});

describe('Claude Code edge cases', () => {
  const write = (name: string, records: unknown[]) => {
    const file = join(work, name);
    writeFileSync(file, records.map((r) => JSON.stringify(r)).join('\n'));
    return file;
  };
  const call = (id: string, name: string, input: unknown) => ({
    type: 'assistant',
    timestamp: '2026-11-30T00:00:00Z',
    sessionId: 's',
    cwd: '/repo',
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  });
  const result = (id: string, toolUseResult: unknown, isError = false) => ({
    type: 'user',
    timestamp: '2026-11-30T00:00:05Z',
    sessionId: 's',
    cwd: '/repo',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }],
    },
    toolUseResult,
  });
  const events = async (file: string) => {
    const warnings: LogWarning[] = [];
    const out: WriteEvent[] = [];
    for await (const e of claudeCodeAdapter({ configDir: work }).parse(file, (w) =>
      warnings.push(w),
    ))
      out.push(e);
    return { out, warnings };
  };

  it('rebuilds the file for MultiEdit and resolves relative paths against cwd', async () => {
    const file = write('multi.jsonl', [
      call('t1', 'MultiEdit', {
        file_path: 'src/a.ts',
        edits: [
          { old_string: 'const a = 1;', new_string: 'const a = 10;' },
          { old_string: 'const c = 3;', new_string: 'const c = 3;\nconst d = 4;' },
        ],
      }),
      result('t1', {
        filePath: '/repo/src/a.ts',
        originalFile: 'const a = 1;\nconst b = 2;\nconst c = 3;\n',
      }),
    ]);
    const { out } = await events(file);
    expect(out).toHaveLength(1);
    expect(out[0]?.file.replace(/\\/g, '/')).toBe('/repo/src/a.ts');
    expect(out[0]?.addedLines).toEqual(['const a = 10;', 'const d = 4;']);
    expect(out[0]?.context).toEqual({
      lines: ['const a = 10;', 'const b = 2;', 'const c = 3;', 'const d = 4;'],
      added: [0, 3],
      complete: true,
    });
  });

  it('skips failed calls, uses the edit text alone without the original file, and keeps calls with no result', async () => {
    const file = write('edge.jsonl', [
      call('t1', 'Edit', { file_path: '/repo/a.ts', old_string: 'x', new_string: 'y' }),
      result('t1', 'Error: string not found', true),
      call('t2', 'Edit', {
        file_path: '/repo/b.ts',
        old_string: 'old line here',
        new_string: 'new line here\nanother one',
      }),
      result('t2', 'not an object'),
      call('t3', 'Write', { file_path: '/repo/c.ts', content: 'written but no result\n' }),
      call('t4', 'Bash', { command: 'echo hi > /repo/d.ts' }),
      call('t5', 'Edit', { file_path: 5 }),
    ]);
    const { out, warnings } = await events(file);
    expect(out.map((e) => e.file)).toEqual(['/repo/b.ts', '/repo/c.ts']);
    expect(out[0]?.context).toEqual({
      lines: ['new line here', 'another one'],
      added: [0, 1],
      complete: false,
    });
    expect(warnings.map((w) => w.message)).toEqual(['Skipped a Edit call with unexpected input.']);
  });
});

describe('reading logs', () => {
  it('warns about a compressed log it cannot read, without failing', async () => {
    const file = join(work, 'not-really.jsonl.zst');
    writeFileSync(file, 'this is not zstd data');
    const warnings: LogWarning[] = [];
    const records = [];
    for await (const r of readJsonl(file, (w) => warnings.push(w))) records.push(r);
    expect(records).toEqual([]);
    expect(warnings).toHaveLength(1);
  });
});

describe('collecting events', () => {
  function memoryStore(): CacheStore & { text?: string } {
    const store: CacheStore & { text?: string } = {
      read: async () => store.text,
      write: async (t) => {
        store.text = t;
      },
    };
    return store;
  }

  it('keeps only files inside the repository and reuses unchanged logs from the cache', async () => {
    const log = join(work, 'events.jsonl');
    writeFileSync(log, 'x');
    let parses = 0;
    const adapter: AgentAdapter = {
      id: 'claude-code',
      locate: async () => [log],
      async *parse() {
        parses++;
        for (const file of ['/repo/src/a.ts', '/elsewhere/b.ts', '/repo']) {
          yield {
            agent: 'claude-code',
            sessionId: 's',
            timestamp: '2026-11-30T00:00:00Z',
            file,
            kind: 'write',
            addedLines: ['const inside = true;'],
          };
        }
      },
    };
    const cache = memoryStore();
    const first = await collectSessionEvents({ repoRoot: '/repo', adapters: [adapter], cache });
    expect([...first.keys()]).toEqual(['src/a.ts']);
    expect(cache.text).not.toContain('const inside'); // fingerprints only, never code
    const second = await collectSessionEvents({ repoRoot: '/repo', adapters: [adapter], cache });
    expect(parses).toBe(1);
    expect(second).toEqual(first);
    writeFileSync(log, 'changed');
    await collectSessionEvents({ repoRoot: '/repo', adapters: [adapter], cache });
    expect(parses).toBe(2);
  });
});

describe('adapters from config', () => {
  it('builds the configured adapters that exist, once each, in config order', () => {
    expect(
      adaptersFor(['codex', 'gemini-cli', 'cursor', 'claude-code', 'codex']).map((a) => a.id),
    ).toEqual(['codex', 'cursor', 'claude-code']);
    expect(adaptersFor(['copilot', 'opencode']).map((a) => a.id)).toEqual(['copilot', 'opencode']);
    expect(adaptersFor([])).toEqual([]);
  });
});
