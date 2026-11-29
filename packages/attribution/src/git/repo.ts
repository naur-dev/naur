// Repository queries: files, blobs, uncommitted changes, history, identity.
// Paths are repo-relative POSIX paths exactly as git prints them (git always uses "/").
// The runner's root must be the repository's top level (see openRepository).
import type { GitRunner } from './run.ts';

/** Splits NUL-terminated output, dropping the empty tail. */
function nulFields(stdout: string): string[] {
  const fields = stdout.split('\0');
  if (fields.at(-1) === '') fields.pop();
  return fields;
}

/** The repository's top-level folder, for a path inside it. */
export async function repoRoot(git: GitRunner): Promise<string> {
  const { stdout } = await git.run(['rev-parse', '--show-toplevel']);
  return stdout.trim();
}

/** The HEAD commit, or undefined in a repository without commits. */
export async function headCommit(git: GitRunner): Promise<string | undefined> {
  const { stdout, exitCode } = await git.run(
    ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'],
    { allowExitCodes: [1] },
  );
  return exitCode === 0 ? stdout.trim() : undefined;
}

/** Tracked files plus untracked files that are not ignored, repo-relative, sorted. */
export async function lsFiles(git: GitRunner): Promise<string[]> {
  const { stdout } = await git.run([
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
  ]);
  return [...new Set(nulFields(stdout))].sort();
}

export interface TreeListing {
  /** File path -> blob SHA. */
  blobs: Map<string, string>;
  /** Submodule paths (gitlinks): folders, never attributed. */
  gitlinks: Set<string>;
}

/** Parses `git ls-tree -r -z` output. */
export function parseLsTree(stdout: string): TreeListing {
  const blobs = new Map<string, string>();
  const gitlinks = new Set<string>();
  for (const entry of nulFields(stdout)) {
    const match = /^\d+ (blob|commit) ([0-9a-f]+)\t(.*)$/s.exec(entry);
    if (match?.[1] === 'blob') blobs.set(match[3] as string, match[2] as string);
    else if (match?.[1] === 'commit') gitlinks.add(match[3] as string);
  }
  return { blobs, gitlinks };
}

/** Every file and submodule in a commit's tree. */
export async function listTree(git: GitRunner, commit: string): Promise<TreeListing> {
  const { stdout } = await git.run(['ls-tree', '-r', '-z', '--full-tree', commit]);
  return parseLsTree(stdout);
}

/** Blob SHA of every file at HEAD. Empty for a repository without commits. */
export async function headBlobs(git: GitRunner): Promise<Map<string, string>> {
  const head = await headCommit(git);
  return head ? (await listTree(git, head)).blobs : new Map();
}

export interface WorkingTreeStatus {
  /** Paths whose working-tree content may differ from HEAD: modified, added, renamed, untracked. */
  changed: Set<string>;
  /** Paths deleted from the working tree or the index. */
  deleted: Set<string>;
  /** Staged renames: new path -> old path. */
  renames: Map<string, string>;
}

/**
 * Parses `git status --porcelain=v1 -z` output. Untracked folders (nested repositories, shown
 * with a trailing "/") are skipped: they are not files.
 */
export function parseStatus(stdout: string): WorkingTreeStatus {
  const changed = new Set<string>();
  const deleted = new Set<string>();
  const renames = new Map<string, string>();
  const fields = nulFields(stdout);
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i] as string;
    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    // Renames and copies are followed by the old path in the next field.
    if (status.includes('R') || status.includes('C')) {
      const old = fields[++i];
      if (old !== undefined && status[0] === 'R') {
        deleted.add(old);
        renames.set(path, old);
      }
    }
    if (path.endsWith('/')) continue;
    if (status.includes('D')) deleted.add(path);
    else changed.add(path);
  }
  return { changed, deleted, renames };
}

/** Uncommitted changes in the working tree and index, including untracked files. */
export async function workingTreeStatus(git: GitRunner): Promise<WorkingTreeStatus> {
  const { stdout } = await git.run(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  return parseStatus(stdout);
}

/** Blob SHAs of working-tree files (as `git add` would store them), in one git call. */
export async function workingBlobs(
  git: GitRunner,
  files: readonly string[],
): Promise<Map<string, string>> {
  if (files.length === 0) return new Map();
  const { stdout } = await git.run(['hash-object', '--stdin-paths'], {
    input: `${files.join('\n')}\n`,
  });
  const shas = stdout.trim().split('\n');
  return new Map(files.map((file, i) => [file, shas[i] as string]));
}

/**
 * Paths touched by any commit reachable from one of the two commits but not both (the
 * symmetric difference). After new commits, an amend or a rebase, these are the files whose
 * history may have changed even if their content did not. Undefined if `from` is gone (for
 * example garbage-collected), so the caller must assume everything changed.
 */
export async function pathsTouchedBetween(
  git: GitRunner,
  from: string,
  to: string,
): Promise<Set<string> | undefined> {
  if (from === to) return new Set();
  const { stdout, exitCode } = await git.run(
    [
      'log',
      '--no-show-signature',
      '--format=',
      '--name-only',
      '--no-renames',
      '-z',
      `${from}...${to}`,
    ],
    { allowExitCodes: [128] },
  );
  if (exitCode !== 0) return undefined;
  return new Set(
    stdout
      .split(/[\0\n]/)
      .map((p) => p.trim())
      .filter(Boolean),
  );
}

/** The first commit, for repo-id. With several root commits, the smallest SHA (deterministic). */
export async function firstCommitSha(git: GitRunner): Promise<string | undefined> {
  if (!(await headCommit(git))) return undefined;
  const { stdout } = await git.run(['rev-list', '--max-parents=0', 'HEAD']);
  return stdout.trim().split('\n').filter(Boolean).sort()[0];
}

/** The URL of the "origin" remote, if there is one. */
export async function remoteUrl(git: GitRunner): Promise<string | undefined> {
  const { stdout, exitCode } = await git.run(['config', '--get', 'remote.origin.url'], {
    allowExitCodes: [1],
  });
  return exitCode === 0 && stdout.trim() ? stdout.trim() : undefined;
}
