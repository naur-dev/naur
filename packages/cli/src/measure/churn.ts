// Churn per region (spec section 8): how many commits in the last 90 days touched the region.
//
// One `git log -p -U0` call lists every first-parent commit since the cut-off with its hunks.
// A hunk's line numbers belong to that commit's version of the file, so each touched range is
// carried forward through the later commits' hunks (and the uncommitted changes) to today's
// line numbers, then compared with today's regions. Renames are followed.
//
// First-parent history keeps the line mapping exact: a merged branch counts as one change to the
// main line (its merge diff), not as each of its commits. Churn is normalised by the repository's
// 95th percentile, so the scale cancels out.
//
// The parsed history is cached in .naur/cache/churn.json per HEAD, so a warm run does not read
// the log again.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { GitRunner } from '@naur/attribution';
import { z } from 'zod';

export const CHURN_DAYS = 90;

export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

export interface FileDiff {
  /** Path before the change; undefined for a new file. */
  oldPath: string | undefined;
  /** Path after the change; undefined for a deleted file. */
  newPath: string | undefined;
  hunks: Hunk[];
}

/** Undoes git's C-style quoting of a path ("a\tb" with quotes). */
export function unquotePath(text: string): string {
  if (!text.startsWith('"') || !text.endsWith('"')) return text;
  const bytes: number[] = [];
  const body = text.slice(1, -1);
  const escapes: Record<string, number> = { n: 10, t: 9, r: 13, b: 8, f: 12, v: 11, a: 7 };
  for (let i = 0; i < body.length; i++) {
    const c = body[i] as string;
    if (c !== '\\') {
      bytes.push(...Buffer.from(c, 'utf8'));
      continue;
    }
    const next = body[i + 1] as string;
    if (/[0-7]/.test(next)) {
      bytes.push(Number.parseInt(body.slice(i + 1, i + 4), 8));
      i += 3;
    } else {
      bytes.push(escapes[next] ?? next.charCodeAt(0));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function sidePath(text: string, prefix: 'a/' | 'b/'): string | undefined {
  const path = unquotePath(text.replace(/\t$/, ''));
  if (path === '/dev/null') return undefined;
  return path.startsWith(prefix) ? path.slice(2) : path;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Parses the file diffs of `git diff -U0` or one commit of `git log -p -U0`. */
export function parseDiff(lines: readonly string[]): FileDiff[] {
  const files: FileDiff[] = [];
  let current: FileDiff | undefined;
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      current = { oldPath: undefined, newPath: undefined, hunks: [] };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith('rename from ')) {
      current.oldPath = unquotePath(line.slice(12));
    } else if (line.startsWith('rename to ')) {
      current.newPath = unquotePath(line.slice(10));
    } else if (line.startsWith('--- ') && current.hunks.length === 0) {
      current.oldPath = sidePath(line.slice(4), 'a/');
    } else if (line.startsWith('+++ ') && current.hunks.length === 0) {
      current.newPath = sidePath(line.slice(4), 'b/');
    } else {
      const match = HUNK.exec(line);
      if (match) {
        current.hunks.push({
          oldStart: Number(match[1]),
          oldCount: match[2] === undefined ? 1 : Number(match[2]),
          newStart: Number(match[3]),
          newCount: match[4] === undefined ? 1 : Number(match[4]),
        });
      }
    }
  }
  return files;
}

/**
 * Where a line of the old version is in the new version, given the hunks between them. A line
 * the hunks changed maps to the start ('lo') or end ('hi') of what replaced it; a deleted line
 * maps to the line after ('lo') or before ('hi') the deletion.
 */
export function mapLine(line: number, hunks: readonly Hunk[], side: 'lo' | 'hi'): number {
  let offset = 0;
  for (const h of hunks) {
    if (h.oldCount === 0) {
      // An insertion after old line oldStart.
      if (line <= h.oldStart) break;
      offset += h.newCount;
      continue;
    }
    if (line < h.oldStart) break;
    if (line <= h.oldStart + h.oldCount - 1) {
      if (h.newCount === 0) return side === 'lo' ? h.newStart + 1 : h.newStart;
      return side === 'lo' ? h.newStart : h.newStart + h.newCount - 1;
    }
    offset += h.newCount - h.oldCount;
  }
  return line + offset;
}

/**
 * A touched place in a file. A range covers lines lo..hi; a gap (a pure deletion) lies between
 * lines lo and hi = lo + 1 and touches a region only if both lines are inside it.
 */
export interface Touch {
  lo: number;
  hi: number;
  gap: boolean;
}

function mapTouch(touch: Touch, hunks: readonly Hunk[]): Touch | undefined {
  if (touch.gap) {
    const lo = mapLine(touch.lo, hunks, 'hi');
    const hi = mapLine(touch.hi, hunks, 'lo');
    return lo < hi ? { lo, hi, gap: true } : undefined;
  }
  const lo = mapLine(touch.lo, hunks, 'lo');
  const hi = mapLine(touch.hi, hunks, 'hi');
  return lo <= hi ? { lo, hi, gap: false } : undefined;
}

export function touchesRange(touch: Touch, start: number, end: number): boolean {
  return touch.gap ? start <= touch.lo && touch.hi <= end : touch.lo <= end && start <= touch.hi;
}

export interface Change {
  /** False for the uncommitted step: it moves lines but is not a commit. */
  counted: boolean;
  /** Committer time of a commit (Unix seconds); absent for the uncommitted step. */
  time?: number;
  files: FileDiff[];
}

/**
 * Touched ranges per current file and per counted change, in today's line numbers.
 * `changes` are newest first; `currentFiles` are the paths that exist today.
 */
export function touchesByFile(
  changes: readonly Change[],
  currentFiles: ReadonlySet<string>,
): Map<string, Touch[][]> {
  // A path in an older version → today's path, or null when that path is not today's file.
  const aliases = new Map<string, string | null>();
  const resolvePath = (path: string): string | null =>
    aliases.has(path) ? (aliases.get(path) ?? null) : currentFiles.has(path) ? path : null;
  // Hunks of later changes per today's file, newest first; applied oldest to newest.
  const later = new Map<string, Hunk[][]>();
  const result = new Map<string, Touch[][]>();

  for (const change of changes) {
    const renames: [string | undefined, string, string | null][] = [];
    for (const file of change.files) {
      if (file.newPath === undefined) continue;
      const current = resolvePath(file.newPath);
      renames.push([file.oldPath, file.newPath, current]);
      if (current === null) continue;
      const steps = later.get(current) ?? [];
      if (change.counted && file.hunks.length > 0) {
        const touches: Touch[] = [];
        for (const h of file.hunks) {
          let touch: Touch | undefined =
            h.newCount === 0
              ? { lo: h.newStart, hi: h.newStart + 1, gap: true }
              : { lo: h.newStart, hi: h.newStart + h.newCount - 1, gap: false };
          for (let i = steps.length - 1; i >= 0 && touch; i--) {
            touch = mapTouch(touch, steps[i] as Hunk[]);
          }
          if (touch) touches.push(touch);
        }
        if (touches.length > 0) result.set(current, [...(result.get(current) ?? []), touches]);
      }
      steps.push(file.hunks);
      later.set(current, steps);
    }
    // Before this change, the old path held what the new path holds now.
    for (const [oldPath, newPath, current] of renames) {
      if (oldPath !== newPath) aliases.set(newPath, null);
      if (oldPath !== undefined) aliases.set(oldPath, current);
    }
  }
  return result;
}

/**
 * Splits `git log -p --format=%x00%ct` output into changes: each commit starts with a NUL
 * and its committer time (Unix seconds).
 */
export function parseLogPatches(stdout: string): Change[] {
  return stdout
    .split('\x00')
    .slice(1)
    .map((chunk) => {
      const lines = chunk.split('\n');
      return { counted: true, time: Number(lines[0]), files: parseDiff(lines.slice(1)) };
    });
}

export const CHURN_CACHE_FILE = '.naur/cache/churn.json';
const CHURN_CACHE_VERSION = 1;

const HunkSchema = z.strictObject({
  oldStart: z.int(),
  oldCount: z.int(),
  newStart: z.int(),
  newCount: z.int(),
});
const ChurnCacheSchema = z.strictObject({
  schemaVersion: z.literal(CHURN_CACHE_VERSION),
  /** The HEAD the history was read from. */
  head: z.string(),
  /** The earliest time the history covers (the --since it was read with). */
  since: z.string(),
  changes: z.array(
    z.strictObject({
      time: z.number(),
      files: z.array(
        z.strictObject({
          oldPath: z.string().optional(),
          newPath: z.string().optional(),
          hunks: z.array(HunkSchema),
        }),
      ),
    }),
  ),
});

async function readChurnCache(
  path: string,
  head: string,
  since: Date,
): Promise<Change[] | undefined> {
  try {
    const parsed = ChurnCacheSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
    if (!parsed.success || parsed.data.head !== head) return undefined;
    // The window only moves forward: a cache read with an earlier --since holds every commit
    // the new window needs.
    if (Date.parse(parsed.data.since) > since.getTime()) return undefined;
    const sinceSeconds = since.getTime() / 1000;
    return parsed.data.changes
      .filter((c) => c.time >= sinceSeconds)
      .map((c) => ({
        counted: true,
        time: c.time,
        files: c.files.map((f) => ({ oldPath: f.oldPath, newPath: f.newPath, hunks: f.hunks })),
      }));
  } catch {
    return undefined;
  }
}

async function writeChurnCache(path: string, head: string, since: Date, changes: Change[]) {
  const body = {
    schemaVersion: CHURN_CACHE_VERSION,
    head,
    since: since.toISOString(),
    changes: changes.map((c) => ({ time: c.time ?? 0, files: c.files })),
  };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.${process.pid}.tmp`, `${JSON.stringify(body)}\n`, 'utf8');
  await rename(`${path}.${process.pid}.tmp`, path);
}

// Fixed a/ and b/ prefixes: diff.noprefix or diff.mnemonicPrefix in the user's git config
// would otherwise change the paths in the diff headers.
const DIFF_FLAGS = [
  '-U0',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--find-renames',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];

/**
 * Touched ranges in today's line numbers, per file and commit, for commits since `since`.
 * `dirty` files have uncommitted changes, whose hunks move lines but are not counted.
 */
export async function readChurn(
  git: GitRunner,
  options: {
    since: Date;
    currentFiles: ReadonlySet<string>;
    head: string | undefined;
    dirty: boolean;
    /** Read and write .naur/cache/churn.json (default true). */
    useCache?: boolean;
  },
): Promise<Map<string, Touch[][]>> {
  const { head, since } = options;
  if (head === undefined) return new Map();
  const cacheFile = join(git.root, CHURN_CACHE_FILE);
  const useCache = options.useCache ?? true;
  const readHistory = async (): Promise<Change[]> => {
    const cached = useCache ? await readChurnCache(cacheFile, head, since) : undefined;
    if (cached) return cached;
    const log = await git.run([
      'log',
      head,
      '--first-parent',
      '--diff-merges=first-parent',
      `--since=${since.toISOString()}`,
      '--format=%x00%ct',
      '-p',
      ...DIFF_FLAGS,
    ]);
    const changes = parseLogPatches(log.stdout);
    if (useCache) await writeChurnCache(cacheFile, head, since, changes);
    return changes;
  };
  const [uncommitted, history] = await Promise.all([
    options.dirty ? git.run(['diff', 'HEAD', ...DIFF_FLAGS]) : Promise.resolve({ stdout: '' }),
    readHistory(),
  ]);
  const changes: Change[] = [
    { counted: false, files: parseDiff(uncommitted.stdout.split('\n')) },
    ...history,
  ];
  return touchesByFile(changes, options.currentFiles);
}

/** Commits that touched lines start..end of a file. */
export function churnOf(
  touches: readonly Touch[][] | undefined,
  start: number,
  end: number,
): number {
  if (!touches) return 0;
  return touches.filter((commit) => commit.some((t) => touchesRange(t, start, end))).length;
}
