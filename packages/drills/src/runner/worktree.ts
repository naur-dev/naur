// Temporary git worktrees for verifying mutants (spec section 10.1, "Verification"; section 13,
// rules 5 and 7). The user's working tree is never touched: the worktree is a detached checkout
// of HEAD under the OS temp folder, with the user's uncommitted files copied in.
//
// Installed dependencies are made available without exposing the user's folders to writes:
//   - node_modules (at the root and next to every package.json) becomes a real folder in the
//     worktree holding one link per package. Tools that write caches into node_modules itself
//     (Vite's .vite-temp, for one) write into the worktree. A package that is the repository's
//     own workspace package links to the worktree's copy, so tests import the mutant.
//   - .venv / venv are linked whole (test runs set PYTHONDONTWRITEBYTECODE).
// Every link is recorded, and removed by naur before git deletes the worktree, so the user's
// folders behind them are never followed and deleted.
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  rmdir,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { type GitRunner, headCommit, lsFiles, workingTreeStatus } from '@naur/attribution';
import { z } from 'zod';

export const WORKTREE_PREFIX = 'naur-wt-';

/** Dependency folders a test run needs and a checkout lacks (git-ignored by convention). */
export const DEPENDENCY_DIRS = ['node_modules', '.venv', 'venv'] as const;

/** Cache folders inside node_modules that are not linked, so tools write them in the worktree. */
const NODE_MODULES_CACHES = new Set(['.cache', '.vite', '.vite-temp', '.vitest', '.vitest-cache']);

/** Written in each worktree: who owns it, and which links naur made. */
const RECORD_FILE = '.naur-worktree.json';
const RecordSchema = z.strictObject({ pid: z.int(), links: z.array(z.string()) });

export interface Worktree {
  /** Absolute path of the worktree. */
  path: string;
}

/** Thrown when there is nothing to check out (a repository without commits). */
export class NoCommitsError extends Error {
  override readonly name = 'NoCommitsError';
  constructor() {
    super(
      'The repository has no commits yet, so naur cannot create a worktree to test mutants. Commit first.',
    );
  }
}

async function present(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function isLink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Removes a link (a symlink or a Windows junction) without touching what it points to. */
async function removeLink(path: string): Promise<void> {
  if (!(await isLink(path))) return;
  try {
    await unlink(path);
  } catch {
    // A directory symlink or junction on Windows is removed with rmdir, which never recurses.
    await rmdir(path);
  }
}

const isInside = (child: string, parent: string) => {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !rel.includes(':');
};

/** The real OS temp folder (no short names, no symlinked /var). */
async function tempRoot(): Promise<string> {
  return realpath(tmpdir());
}

/** Settings for checking out: no repository hooks, no LFS downloads (rules 4 and 6). */
async function checkoutSettings(): Promise<string[]> {
  return [
    '-c',
    `core.hooksPath=${join(await tempRoot(), 'naur-no-hooks')}`,
    '-c',
    'filter.lfs.smudge=',
    '-c',
    'filter.lfs.process=',
    '-c',
    'filter.lfs.required=false',
  ];
}

/**
 * Mirrors a node_modules folder: a real folder with one link per package (scoped packages one
 * level deeper). A package that resolves into the repository (a workspace package) links to
 * the same path in the worktree.
 */
async function mirrorNodeModules(
  source: string,
  target: string,
  root: string,
  worktree: string,
  links: string[],
): Promise<void> {
  await mkdir(target, { recursive: true });
  const realRoot = await realpath(root);
  const linkTo = async (from: string, to: string) => {
    let real: string;
    try {
      real = await realpath(from);
    } catch {
      return; // a broken link in the user's node_modules
    }
    const own = isInside(real, realRoot) && !real.split(sep).includes('node_modules');
    const destination = own ? join(worktree, relative(realRoot, real)) : real;
    await symlink(destination, to, 'junction');
    links.push(to);
  };
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (NODE_MODULES_CACHES.has(entry.name)) continue;
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.name.startsWith('@') && entry.isDirectory()) {
      await mkdir(to, { recursive: true });
      for (const scoped of await readdir(from)) await linkTo(join(from, scoped), join(to, scoped));
    } else if (entry.isDirectory() || entry.isSymbolicLink()) {
      await linkTo(from, to);
    }
  }
}

/** Folders that have their own installed dependencies: the root and every package.json folder. */
async function dependencyRoots(git: GitRunner): Promise<string[]> {
  const dirs = new Set(['.']);
  for (const file of await lsFiles(git)) {
    if (basename(file) !== 'package.json' || file.split('/').includes('node_modules')) continue;
    dirs.add(dirname(file));
  }
  return [...dirs].sort();
}

async function linkDependencies(git: GitRunner, worktree: string, links: string[]): Promise<void> {
  for (const dir of await dependencyRoots(git)) {
    for (const name of DEPENDENCY_DIRS) {
      const source = join(git.root, dir, name);
      const target = join(worktree, dir, name);
      if (!(await present(source)) || (await present(target))) continue;
      if (name === 'node_modules') {
        await mirrorNodeModules(source, target, git.root, worktree, links);
      } else {
        await mkdir(dirname(target), { recursive: true });
        await symlink(await realpath(source), target, 'junction');
        links.push(target);
      }
    }
  }
}

/**
 * A detached worktree of HEAD under the OS temp folder, matching the working tree: changed and
 * untracked files are copied in (except naur's own .naur/), deleted files removed, and
 * dependencies linked.
 */
export async function createWorktree(git: GitRunner): Promise<Worktree> {
  if (!(await headCommit(git))) throw new NoCommitsError();
  const path = await mkdtemp(join(await tempRoot(), WORKTREE_PREFIX));
  const links: string[] = [];
  const record = () =>
    writeFile(join(path, RECORD_FILE), JSON.stringify({ pid: process.pid, links }), 'utf8');
  await git.run([
    ...(await checkoutSettings()),
    'worktree',
    'add',
    '--detach',
    '--quiet',
    path,
    'HEAD',
  ]);
  try {
    await record();
    const status = await workingTreeStatus(git);
    for (const file of status.changed) {
      if (file === '.naur' || file.startsWith('.naur/')) continue;
      const target = join(path, file);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(git.root, file), target).catch(() => {});
    }
    for (const file of status.deleted) await rm(join(path, file), { force: true });
    await linkDependencies(git, path, links);
    await record();
  } catch (error) {
    await record().catch(() => {});
    await removeWorktree(git, { path });
    throw error;
  }
  return { path };
}

async function readRecord(path: string): Promise<z.infer<typeof RecordSchema> | undefined> {
  try {
    const parsed = RecordSchema.safeParse(
      JSON.parse(await readFile(join(path, RECORD_FILE), 'utf8')),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Every link under the worktree's dependency folders, in case the record is missing. */
async function findLinks(dir: string, depth: number, out: string[]): Promise<void> {
  if (depth < 0) return;
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) out.push(path);
    else if (entry.isDirectory() && entry.name !== '.git') await findLinks(path, depth - 1, out);
  }
}

/**
 * Removes a worktree: first naur's links, then the checkout (git worktree remove --force),
 * then anything left, and finally git's record of it.
 */
export async function removeWorktree(git: GitRunner, worktree: Worktree): Promise<void> {
  const temp = await tempRoot();
  const real = await realpath(worktree.path).catch(() => worktree.path);
  if (!basename(real).startsWith(WORKTREE_PREFIX) || !isInside(real, temp)) {
    throw new Error(`Refusing to remove ${worktree.path}: not a naur worktree in the temp folder.`);
  }
  const record = await readRecord(real);
  for (const link of [...(record?.links ?? [])].reverse()) await removeLink(link);
  // Links naur may not have recorded (a crash mid-creation): every link up to four levels deep.
  const stray: string[] = [];
  await findLinks(real, 4, stray);
  for (const link of stray) await removeLink(link);
  await git.run(['worktree', 'remove', '--force', real], { allowExitCodes: [128] });
  await rm(real, { recursive: true, force: true });
  await git.run(['worktree', 'prune']);
}

function alive(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * This repository's naur worktrees left by a run that is no longer alive. A worktree whose
 * owner is still running (another `naur prepare`) is left alone.
 */
export async function staleWorktrees(git: GitRunner): Promise<string[]> {
  const temp = await tempRoot();
  const { stdout } = await git.run(['worktree', 'list', '--porcelain']);
  const stale: string[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('worktree ')) continue;
    const path = line.slice('worktree '.length).trim();
    if (!basename(path).startsWith(WORKTREE_PREFIX)) continue;
    const real = await realpath(path).catch(() => path);
    if (!isInside(real, temp)) continue;
    const record = await readRecord(real);
    if (record && alive(record.pid)) continue;
    stale.push(real);
  }
  return stale;
}

/** Removes worktrees a crashed run left behind (section 13, rule 7: cleanup on next start). */
export async function cleanupStaleWorktrees(git: GitRunner): Promise<number> {
  const stale = await staleWorktrees(git);
  for (const path of stale) await removeWorktree(git, { path });
  await git.run(['worktree', 'prune']);
  return stale.length;
}
