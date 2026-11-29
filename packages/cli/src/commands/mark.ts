// naur mark / naur unmark: manual attribution for files, folders or line ranges
// (spec sections 6.1 and 14). Writes only .naur/marks.toml (CLAUDE.md rule 1).
import { realpath } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import {
  addMark,
  MARKS_FILE,
  type Mark,
  markLookup,
  openRepository,
  readMarks,
  removeMark,
  writeMarks,
} from '@naur/attribution';
import { AGENT_IDS, type AgentId, isAgentId, splitLines } from '@naur/core';
import type { Command } from 'commander';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';

export interface Target {
  /** Repo-relative POSIX path; folders end with "/". */
  path: string;
  lines?: [number, number];
}

/** Splits "path", "path:12" or "path:10-24" (a Windows drive colon is left alone). */
export function parseTargetArgument(argument: string): { path: string; lines?: [number, number] } {
  const match = /^(.+?):(\d+)(?:-(\d+))?$/.exec(argument);
  if (!match) return { path: argument };
  const start = Number(match[2]);
  const end = match[3] === undefined ? start : Number(match[3]);
  if (start < 1 || end < start) {
    throw new CliError(
      `Invalid line range in "${argument}". Use path:start-end with 1 <= start <= end.`,
    );
  }
  return { path: match[1] as string, lines: [start, end] };
}

const realpathNative = promisify(realpath.native);

async function kindOf(path: string): Promise<'file' | 'folder' | 'missing'> {
  try {
    return (await stat(path)).isDirectory() ? 'folder' : 'file';
  } catch {
    return 'missing';
  }
}

/**
 * The canonical spelling of a path: symlinks resolved and, on case-insensitive file systems,
 * the case stored on disk. For a missing path, its nearest existing parent is canonicalised.
 */
export async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpathNative(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(await canonicalPath(parent), basename(path));
  }
}

/** A path relative to the repository root, with "/" separators (git's spelling). */
function repoRelative(root: string, absolute: string): string {
  const rel = relative(root, absolute);
  // Only convert the platform separator: on POSIX a "\" is part of the file name.
  return sep === '\\' ? rel.replace(/\\/g, '/') : rel;
}

interface Context {
  root: string;
  base: string;
}

async function resolveContext(io: CliIo, repoOption: string | undefined): Promise<Context> {
  const requested = repoOption ? resolve(io.cwd, repoOption) : io.cwd;
  if ((await kindOf(requested)) !== 'folder') {
    throw new CliError(`${requested} is not a folder. Check the path given to --repo.`);
  }
  const git = await openRepository(requested);
  return { root: await canonicalPath(git.root), base: await canonicalPath(requested) };
}

/** Turns a command-line path into a repo-relative target. Missing paths are allowed only for unmark. */
async function toTarget(argument: string, context: Context, mustExist: boolean): Promise<Target> {
  const { path, lines } = parseTargetArgument(argument);
  const absolute = await canonicalPath(resolve(context.base, path));
  const rel = repoRelative(context.root, absolute);
  if (rel === '' || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) {
    throw new CliError(
      `${argument} is not a file or folder inside the repository (${context.root}).`,
    );
  }
  const kind = await kindOf(absolute);
  if (kind === 'missing' && mustExist) {
    throw new CliError(`${argument} does not exist.`);
  }
  const isFolder = kind === 'folder' || (kind === 'missing' && /[\\/]$/.test(path));
  if (isFolder && lines) {
    throw new CliError(`${argument} is a folder; line ranges are for files only.`);
  }
  const target: Target = { path: isFolder ? `${rel.replace(/\/$/, '')}/` : rel };
  if (lines) target.lines = lines;
  return target;
}

const describeTarget = (t: Target) => (t.lines ? `${t.path}:${t.lines[0]}-${t.lines[1]}` : t.path);

const describeMark = (m: Mark) =>
  `${m.lines ? `${m.path}:${m.lines[0]}-${m.lines[1]}` : m.path} (${
    m.author === 'agent' ? `agent-written, ${m.agent ?? 'unknown-agent'}` : 'human-written'
  })`;

function lineCountOf(text: string): number {
  const lines = splitLines(text);
  return lines.at(-1) === '' ? lines.length - 1 : lines.length;
}

interface MarkOptions {
  agent?: string | boolean;
  human?: boolean;
}

function authorFrom(options: MarkOptions): { author: 'agent' | 'human'; agent?: AgentId } {
  if (options.agent !== undefined && options.human) {
    throw new CliError('Use either --agent or --human, not both.');
  }
  if (options.human) return { author: 'human' };
  if (options.agent === undefined || options.agent === false) {
    throw new CliError('Say who wrote the code: --agent [id] or --human.');
  }
  if (options.agent === true) return { author: 'agent', agent: 'unknown-agent' };
  if (!isAgentId(options.agent)) {
    throw new CliError(`Unknown agent "${options.agent}". Known agents: ${AGENT_IDS.join(', ')}.`);
  }
  return { author: 'agent', agent: options.agent };
}

type Globals = { repo?: string; json?: boolean; quiet?: boolean };

const FILE_NOTE =
  `Marks are saved in ${MARKS_FILE}, which naur rewrites in a fixed order ` +
  '(comments added by hand are not kept).';

/** Adds `naur mark` and `naur unmark` to the program. */
export function registerMarkCommands(program: Command, io: CliIo): void {
  program
    .command('mark')
    .description('mark files, folders or line ranges as agent- or human-written')
    .argument('<paths...>', 'files, folders, or file:start-end line ranges')
    .option('--agent [id]', `written by an agent (${AGENT_IDS.join(', ')})`)
    .option('--human', 'written by a person')
    .addHelpText(
      'after',
      `\nThe most specific mark wins: a line range, then a file, then the deepest folder.\n${FILE_NOTE}`,
    )
    .action(async (paths: string[], options: MarkOptions, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const who = authorFrom(options);
      const context = await resolveContext(io, globals.repo);
      let marks = await readMarks(context.root);
      const targets: Target[] = [];
      for (const argument of paths) {
        const target = await toTarget(argument, context, true);
        const mark: Mark = { path: target.path, author: who.author };
        if (target.lines) mark.lines = target.lines;
        if (who.agent) mark.agent = who.agent;
        marks = addMark(marks, mark);
        targets.push(target);
      }
      await writeMarks(context.root, marks);
      if (globals.json) {
        io.stdout(`${JSON.stringify({ marked: targets, ...who, marks }, null, 2)}\n`);
        return;
      }
      if (globals.quiet) return;
      const label = who.author === 'agent' ? `agent-written (${who.agent})` : 'human-written';
      for (const t of targets) {
        io.stdout(`Marked ${describeTarget(t)} as ${label}.\n`);
        // A folder or file mark does not replace more specific marks inside it.
        const inner = marks.filter(
          (m) =>
            (t.path.endsWith('/') && m.path !== t.path && m.path.startsWith(t.path)) ||
            (!t.path.endsWith('/') && !t.lines && m.path === t.path && m.lines),
        );
        if (inner.length > 0) {
          io.stdout(
            `  ${inner.length} more specific mark(s) inside still take priority: ${inner
              .map(describeMark)
              .join(', ')}.\n`,
          );
        }
      }
      io.stdout(`Saved ${MARKS_FILE}. Commit it to share these marks with your team.\n`);
    });

  program
    .command('unmark')
    .description('remove manual attribution marks')
    .argument('<paths...>', 'files, folders, or file:start-end line ranges')
    .addHelpText(
      'after',
      '\nUnmarking lines of a file marked as a whole turns its mark into line ranges, so lines ' +
        `added to the file later are not marked.\n${FILE_NOTE}`,
    )
    .action(async (paths: string[], _options: unknown, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const context = await resolveContext(io, globals.repo);
      let marks = await readMarks(context.root);
      const removed: Target[] = [];
      const untouched: Target[] = [];
      const notes: string[] = [];
      for (const argument of paths) {
        const target = await toTarget(argument, context, false);
        let lineCount: number | undefined;
        if (target.lines) {
          try {
            lineCount = lineCountOf(await readFile(join(context.root, target.path), 'utf8'));
          } catch {
            lineCount = undefined;
          }
        }
        const wasWholeFile =
          target.lines !== undefined && marks.some((m) => m.path === target.path && !m.lines);
        const result = removeMark(marks, target.path, target.lines, lineCount);
        marks = result.marks;
        (result.changed ? removed : untouched).push(target);
        if (wasWholeFile) {
          const left = marks.filter((m) => m.path === target.path).map(describeMark);
          notes.push(
            `${target.path} was marked as a whole file; it is now marked as ${
              left.join(', ') || 'nothing'
            }. Lines added later are not marked.`,
          );
        }
        // A broader mark (a folder, or the whole file) may still cover what was unmarked.
        if (!target.path.endsWith('/')) {
          const still = markLookup(marks, target.path)(target.lines?.[0] ?? 1);
          if (still) {
            notes.push(
              `${describeTarget(target)} is still covered by the mark ${describeMark(still)}.`,
            );
          }
        }
      }
      if (removed.length > 0) await writeMarks(context.root, marks);
      if (globals.json) {
        io.stdout(
          `${JSON.stringify({ unmarked: removed, notMarked: untouched, notes, marks }, null, 2)}\n`,
        );
        return;
      }
      if (globals.quiet) return;
      for (const t of removed) io.stdout(`Unmarked ${describeTarget(t)}.\n`);
      for (const t of untouched) io.stdout(`${describeTarget(t)} had no marks of its own.\n`);
      for (const note of notes) io.stdout(`  ${note}\n`);
    });
}
