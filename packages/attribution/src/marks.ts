// Manual attribution marks: .naur/marks.toml (spec sections 6.1 and 12.1). Marks always win
// over other evidence and are meant to be committed, so a team shares its corrections.
//
//   schema_version = 1
//
//   [[marks]]
//   path = "src/gen/"          # a folder (trailing slash) or a file
//   author = "agent"
//   agent = "codex"
//
//   [[marks]]
//   path = "src/user.ts"
//   lines = "10-24"            # optional: only these lines (files only)
//   author = "human"
//
// The most specific mark wins: a line range, then a whole file, then the deepest folder.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type AgentId, AgentIdSchema, type LineLabel } from '@naur/core';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { z } from 'zod';

export const MARKS_SCHEMA_VERSION = 1;
export const MARKS_FILE = '.naur/marks.toml';

export interface Mark {
  /** Repo-relative POSIX path. A trailing "/" marks a folder. */
  path: string;
  /** Inclusive 1-based line range; files only. Absent: the whole file or folder. */
  lines?: [number, number];
  author: 'agent' | 'human';
  /** Only for author "agent". Defaults to "unknown-agent". */
  agent?: AgentId;
}

/** Thrown for a marks file or mark that is invalid (exit code 2). */
export class MarksError extends Error {
  override readonly name = 'MarksError';
}

/** True for a safe repo-relative POSIX path: no "..", no absolute or drive paths. */
export function isRepoRelativePath(path: string): boolean {
  if (!path || path.includes('\\') || path.startsWith('/') || /^[a-z]:/i.test(path)) return false;
  return path
    .replace(/\/$/, '')
    .split('/')
    .every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

const RangeText = z
  .string()
  .regex(/^\d+-\d+$/, 'must look like "10-24"')
  .transform((text) => text.split('-').map(Number) as [number, number])
  .refine(
    ([start, end]) => start >= 1 && start <= end,
    'must be a range start-end with 1 <= start <= end',
  );

const MarkEntrySchema = z
  .strictObject({
    path: z.string().refine(isRepoRelativePath, 'must be a repo-relative path without ".."'),
    lines: RangeText.optional(),
    author: z.enum(['agent', 'human']),
    agent: AgentIdSchema.optional(),
  })
  .refine((m) => !(m.lines && m.path.endsWith('/')), {
    message: 'a folder mark cannot have lines',
    path: ['lines'],
  })
  .refine((m) => !(m.agent && m.author === 'human'), {
    message: 'only agent marks name an agent',
    path: ['agent'],
  });

const MarksFileSchema = z.strictObject({
  schema_version: z.literal(MARKS_SCHEMA_VERSION),
  marks: z.array(MarkEntrySchema).default([]),
});

function toMark(entry: z.infer<typeof MarkEntrySchema>): Mark {
  const mark: Mark = { path: entry.path, author: entry.author };
  if (entry.lines) mark.lines = entry.lines;
  if (entry.agent) mark.agent = entry.agent;
  return mark;
}

/** Parses marks.toml text. */
export function parseMarks(text: string): Mark[] {
  let raw: unknown;
  try {
    raw = parseToml(text);
  } catch (error) {
    throw new MarksError(
      `${MARKS_FILE} is not valid TOML: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsed = MarksFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.') || '(top level)'}: ${i.message}`)
      .join('; ');
    throw new MarksError(`${MARKS_FILE} is invalid: ${issues}`);
  }
  return sortMarks(parsed.data.marks.map(toMark));
}

function compareMarks(a: Mark, b: Mark): number {
  if (a.path !== b.path) return a.path < b.path ? -1 : 1;
  return (a.lines?.[0] ?? 0) - (b.lines?.[0] ?? 0);
}

function sortMarks(marks: readonly Mark[]): Mark[] {
  return [...marks].sort(compareMarks);
}

/** marks.toml text, sorted by path and line, so the same marks always give the same bytes. */
export function stringifyMarks(marks: readonly Mark[]): string {
  const entries = sortMarks(marks).map((m) => ({
    path: m.path,
    ...(m.lines ? { lines: `${m.lines[0]}-${m.lines[1]}` } : {}),
    author: m.author,
    ...(m.author === 'agent' ? { agent: m.agent ?? 'unknown-agent' } : {}),
  }));
  const header =
    '# Manual attribution marks for naur. Commit this file to share corrections.\n' +
    '# Edit with `naur mark` and `naur unmark`.\n\n';
  const body = stringifyToml({ schema_version: MARKS_SCHEMA_VERSION });
  const tables = entries.length ? `\n\n${stringifyToml({ marks: entries })}` : '';
  return `${`${header}${body}${tables}`.replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

/** Reads <root>/.naur/marks.toml. A missing file means no marks. */
export async function readMarks(root: string): Promise<Mark[]> {
  let text: string;
  try {
    text = await readFile(join(root, MARKS_FILE), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return parseMarks(text);
}

/** Writes <root>/.naur/marks.toml (atomically: a temp file, then rename). */
export async function writeMarks(root: string, marks: readonly Mark[]): Promise<void> {
  const dir = join(root, '.naur');
  await mkdir(dir, { recursive: true });
  const target = join(root, MARKS_FILE);
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, stringifyMarks(marks), 'utf8');
  await rename(temp, target);
}

/** Removes the lines [start, end] from a ranged mark; gives 0, 1 or 2 marks. */
function cutRange(mark: Mark & { lines: [number, number] }, start: number, end: number): Mark[] {
  const [a, b] = mark.lines;
  if (end < a || start > b) return [mark];
  const pieces: Mark[] = [];
  if (a < start) pieces.push({ ...mark, lines: [a, start - 1] });
  if (b > end) pieces.push({ ...mark, lines: [end + 1, b] });
  return pieces;
}

function validate(mark: Mark): void {
  const entry = {
    path: mark.path,
    ...(mark.lines ? { lines: `${mark.lines[0]}-${mark.lines[1]}` } : {}),
    author: mark.author,
    ...(mark.agent ? { agent: mark.agent } : {}),
  };
  const parsed = MarkEntrySchema.safeParse(entry);
  if (!parsed.success) {
    throw new MarksError(
      `Invalid mark for ${mark.path}: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
}

/**
 * Adds a mark. It replaces what it overlaps on the same path: a whole-file or folder mark
 * replaces every mark on that path; a line range cuts overlapping ranges. A narrower mark
 * (a range inside a marked file) is kept alongside, since the most specific mark wins.
 */
export function addMark(marks: readonly Mark[], mark: Mark): Mark[] {
  validate(mark);
  const added: Mark =
    mark.author === 'agent' ? { ...mark, agent: mark.agent ?? 'unknown-agent' } : mark;
  const lines = mark.lines;
  const kept = marks.flatMap((m) => {
    if (m.path !== mark.path) return [m];
    if (!lines) return [];
    if (!m.lines) return [m];
    return cutRange(m as Mark & { lines: [number, number] }, lines[0], lines[1]);
  });
  return sortMarks([...kept, added]);
}

export interface RemoveMarkResult {
  marks: Mark[];
  /** False when nothing matched. */
  changed: boolean;
}

/**
 * Removes marks. Without lines: every mark on the path (and, for a folder, beneath it).
 * With lines: those lines are cut from ranged marks, and a whole-file mark is split around
 * them (which needs the file's line count).
 */
export function removeMark(
  marks: readonly Mark[],
  path: string,
  lines?: [number, number],
  lineCount?: number,
): RemoveMarkResult {
  let result: Mark[];
  if (!lines) {
    const isFolder = path.endsWith('/');
    result = marks.filter((m) => !(m.path === path || (isFolder && m.path.startsWith(path))));
  } else {
    const [start, end] = lines;
    result = marks.flatMap((m) => {
      if (m.path !== path) return [m];
      if (m.lines) return cutRange(m as Mark & { lines: [number, number] }, start, end);
      if (lineCount === undefined) {
        throw new MarksError(
          `${path} is marked as a whole file; its line count is needed to unmark lines.`,
        );
      }
      const whole = { ...m, lines: [1, Math.max(1, lineCount)] as [number, number] };
      return cutRange(whole, start, end);
    });
  }
  const sorted = sortMarks(result);
  return { marks: sorted, changed: JSON.stringify(sorted) !== JSON.stringify(sortMarks(marks)) };
}

/** The mark that applies to each line of one file (most specific first), or undefined. */
export function markLookup(
  marks: readonly Mark[],
  file: string,
): (line: number) => Mark | undefined {
  const ranges = marks.filter((m) => m.path === file && m.lines);
  const whole = marks.find((m) => m.path === file && !m.lines);
  const folder = marks
    .filter((m) => m.path.endsWith('/') && file.startsWith(m.path))
    .sort((a, b) => b.path.length - a.path.length)[0];
  const fallback = whole ?? folder;
  return (line) =>
    ranges.find((m) => m.lines && line >= m.lines[0] && line <= m.lines[1]) ?? fallback;
}

/** The line label a mark gives: always high confidence. */
export function labelFromMark(mark: Mark, line: number): LineLabel {
  return mark.author === 'agent'
    ? {
        line,
        author: 'agent',
        agent: mark.agent ?? 'unknown-agent',
        confidence: 'high',
        source: 'manual',
      }
    : { line, author: 'human', confidence: 'high', source: 'manual' };
}
