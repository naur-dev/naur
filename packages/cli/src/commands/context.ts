// Shared set-up for commands that work on a repository: the repository, its settings, "now"
// and the personal data folder.
import { stat } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { type GitRunner, openRepository } from '@naur/attribution';
import type { NaurConfig } from '@naur/core';
import { currentPlatform, loadConfig } from '../config.ts';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { personalDataDir } from '../stores.ts';
import { canonicalPath } from './mark.ts';

export type Globals = {
  repo?: string;
  json?: boolean;
  quiet?: boolean;
  verbose?: boolean;
  color?: boolean;
};

/** The repository for --repo (default: the working folder). Exit 4 if it is not one. */
export async function openRepo(io: CliIo, repoOption: string | undefined): Promise<GitRunner> {
  const requested = repoOption ? resolve(io.cwd, repoOption) : io.cwd;
  let isFolder = false;
  try {
    isFolder = (await stat(requested)).isDirectory();
  } catch {
    // reported below
  }
  if (!isFolder) {
    throw new CliError(`${requested} is not a folder. Check the path given to --repo.`);
  }
  return openRepository(requested);
}

/**
 * The time to measure at. NAUR_NOW (an ISO 8601 time) fixes it, so tests and scripts get the
 * same output for the same input (CLAUDE.md rule 9).
 */
export function nowFrom(env: Record<string, string | undefined>): Date {
  const fixed = env.NAUR_NOW;
  if (fixed === undefined || fixed === '') return new Date();
  const time = Date.parse(fixed);
  if (Number.isNaN(time)) {
    throw new CliError(
      `NAUR_NOW="${fixed}" is not a time. Use ISO 8601, e.g. 2026-11-30T12:00:00Z.`,
    );
  }
  return new Date(time);
}

export interface RepoContext {
  git: GitRunner;
  config: NaurConfig;
  now: Date;
  env: Record<string, string | undefined>;
  /** <data-dir>/naur/<repo-id> */
  dataDir: string;
}

export async function repoContext(io: CliIo, globals: Globals): Promise<RepoContext> {
  const env = io.env ?? process.env;
  const git = await openRepo(io, globals.repo);
  const [config, dataDir] = await Promise.all([
    loadConfig(git.root),
    personalDataDir(git, { ...currentPlatform(), env }),
  ]);
  return { git, config, now: nowFrom(env), env, dataDir };
}

/**
 * A --path argument as a repo-relative POSIX folder or file ("" for the whole repository).
 * Both sides are canonicalised first: git reports the real top level, while the working
 * folder may be spelt through a symlink (/var → /private/var on macOS), a Windows short name
 * (RUNNER~1) or another letter case.
 */
export async function repoRelativePath(root: string, cwd: string, path: string): Promise<string> {
  const rel = relative(await canonicalPath(root), await canonicalPath(resolve(cwd, path)));
  const posix = sep === '\\' ? rel.replace(/\\/g, '/') : rel;
  if (
    posix === '..' ||
    posix.startsWith('../') ||
    /^[A-Za-z]:/.test(posix) ||
    posix.startsWith('/')
  ) {
    throw new CliError(`--path ${path} is outside the repository (${root}).`);
  }
  return posix.replace(/\/$/, '');
}

/** True if a repo-relative file is the path or inside it. */
export function isUnder(file: string, path: string): boolean {
  return path === '' || file === path || file.startsWith(`${path}/`);
}
