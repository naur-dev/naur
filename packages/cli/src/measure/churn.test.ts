import { describe, expect, it } from 'vitest';
import {
  type Change,
  churnOf,
  mapLine,
  parseDiff,
  parseLogPatches,
  touchesByFile,
  unquotePath,
} from './churn.ts';

const diff = (path: string, ...hunks: string[]) => [
  `diff --git a/${path} b/${path}`,
  `--- a/${path}`,
  `+++ b/${path}`,
  ...hunks,
];

describe('parseDiff', () => {
  it('reads hunks with and without counts, new files and renames', () => {
    const files = parseDiff([
      ...diff('a.ts', '@@ -3 +3,2 @@ ctx', '-x', '+y', '+z', '@@ -10,2 +11,0 @@'),
      'diff --git a/new.ts b/new.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/new.ts',
      '@@ -0,0 +1,4 @@',
      'diff --git a/old name.ts b/moved.ts',
      'similarity index 90%',
      'rename from old name.ts',
      'rename to moved.ts',
      '--- a/old name.ts',
      '+++ b/moved.ts',
      '@@ -1 +1 @@',
    ]);
    expect(files).toEqual([
      {
        oldPath: 'a.ts',
        newPath: 'a.ts',
        hunks: [
          { oldStart: 3, oldCount: 1, newStart: 3, newCount: 2 },
          { oldStart: 10, oldCount: 2, newStart: 11, newCount: 0 },
        ],
      },
      {
        oldPath: undefined,
        newPath: 'new.ts',
        hunks: [{ oldStart: 0, oldCount: 0, newStart: 1, newCount: 4 }],
      },
      {
        oldPath: 'old name.ts',
        newPath: 'moved.ts',
        hunks: [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }],
      },
    ]);
  });

  it('unquotes paths git quotes', () => {
    expect(unquotePath('"a\\tb.ts"')).toBe('a\tb.ts');
    expect(unquotePath('"caf\\303\\251.ts"')).toBe('café.ts');
    expect(unquotePath('plain.ts')).toBe('plain.ts');
  });

  it('splits git log -p output at the NUL commit markers and reads each commit time', () => {
    const out = `\x001700000200\n\n${diff('a.ts', '@@ -1 +1 @@').join('\n')}\n\x001700000100\n\n${diff('b.ts', '@@ -2 +2 @@').join('\n')}\n`;
    const changes = parseLogPatches(out);
    expect(changes.map((c) => c.files.map((f) => f.newPath))).toEqual([['a.ts'], ['b.ts']]);
    expect(changes.map((c) => c.time)).toEqual([1700000200, 1700000100]);
  });
});

describe('mapLine', () => {
  // Old 1..10 → new: 2 lines inserted after old line 2; old 5..6 replaced by 3 lines; old 8 deleted.
  const hunks = [
    { oldStart: 2, oldCount: 0, newStart: 3, newCount: 2 },
    { oldStart: 5, oldCount: 2, newStart: 7, newCount: 3 },
    { oldStart: 8, oldCount: 1, newStart: 10, newCount: 0 },
  ];
  it('shifts unchanged lines by what came before them', () => {
    expect(mapLine(1, hunks, 'lo')).toBe(1);
    expect(mapLine(2, hunks, 'lo')).toBe(2);
    expect(mapLine(3, hunks, 'lo')).toBe(5); // +2 inserted
    expect(mapLine(7, hunks, 'lo')).toBe(10); // +2, then +1 from the replacement
    expect(mapLine(9, hunks, 'lo')).toBe(11); // the deletion takes one back
  });
  it('maps changed lines to the ends of their replacement and deleted lines to their neighbours', () => {
    expect(mapLine(5, hunks, 'lo')).toBe(7);
    expect(mapLine(6, hunks, 'hi')).toBe(9);
    expect(mapLine(8, hunks, 'lo')).toBe(11);
    expect(mapLine(8, hunks, 'hi')).toBe(10);
  });
});

describe('touchesByFile', () => {
  const change = (counted: boolean, path: string, ...hunks: string[]): Change => ({
    counted,
    files: parseDiff(diff(path, ...hunks)),
  });

  it('carries older changes forward to today’s line numbers', () => {
    // Newest first: commit 2 inserts 5 lines at the top; commit 1 changed old line 3.
    const touches = touchesByFile(
      [change(true, 'a.ts', '@@ -0,0 +1,5 @@'), change(true, 'a.ts', '@@ -3 +3 @@')],
      new Set(['a.ts']),
    );
    expect(touches.get('a.ts')).toEqual([
      [{ lo: 1, hi: 5, gap: false }],
      [{ lo: 8, hi: 8, gap: false }],
    ]);
    // A region on today's lines 7..9 was touched once (commit 1), one on 1..3 once (commit 2).
    expect(churnOf(touches.get('a.ts'), 7, 9)).toBe(1);
    expect(churnOf(touches.get('a.ts'), 1, 3)).toBe(1);
    expect(churnOf(touches.get('a.ts'), 20, 30)).toBe(0);
  });

  it('moves lines through uncommitted changes without counting them', () => {
    const touches = touchesByFile(
      [change(false, 'a.ts', '@@ -0,0 +1,2 @@'), change(true, 'a.ts', '@@ -4 +4 @@')],
      new Set(['a.ts']),
    );
    expect(touches.get('a.ts')).toEqual([[{ lo: 6, hi: 6, gap: false }]]);
  });

  it('drops changes whose lines were later deleted and counts deletions inside a region', () => {
    const touches = touchesByFile(
      [
        change(true, 'a.ts', '@@ -2,3 +1,0 @@'), // deletes old lines 2..4
        change(true, 'a.ts', '@@ -3 +3 @@'), // changed line 3, which is now gone
      ],
      new Set(['a.ts']),
    );
    expect(touches.get('a.ts')).toEqual([[{ lo: 1, hi: 2, gap: true }]]);
    expect(churnOf(touches.get('a.ts'), 1, 2)).toBe(1); // the deletion was inside 1..2
    expect(churnOf(touches.get('a.ts'), 2, 5)).toBe(0); // only next to it
  });

  it('follows renames and ignores files that no longer exist', () => {
    const rename: Change = {
      counted: true,
      files: parseDiff(['diff --git a/old.ts b/new.ts', 'rename from old.ts', 'rename to new.ts']),
    };
    const touches = touchesByFile(
      [rename, change(true, 'old.ts', '@@ -2 +2 @@'), change(true, 'gone.ts', '@@ -1 +1 @@')],
      new Set(['new.ts']),
    );
    expect([...touches.keys()]).toEqual(['new.ts']);
    expect(churnOf(touches.get('new.ts'), 2, 2)).toBe(1);
  });

  it('does not credit history of an older file with the same path to a re-created file', () => {
    const touches = touchesByFile(
      [
        {
          counted: true,
          files: parseDiff([
            'diff --git a/a.ts b/a.ts',
            '--- /dev/null',
            '+++ b/a.ts',
            '@@ -0,0 +1,3 @@',
          ]),
        },
        change(true, 'a.ts', '@@ -1 +1 @@'),
      ],
      new Set(['a.ts']),
    );
    expect(touches.get('a.ts')).toHaveLength(1);
  });
});
