// The only place naur starts git. Every command is local and read-only: naur never
// fetches, and GIT_OPTIONAL_LOCKS=0 stops `git status` from refreshing the index.
// node:child_process rather than a wrapper library: it loads instantly, which matters for the
// start-up of every naur command.
import { spawn } from 'node:child_process';

export interface GitRunOptions {
  /** Written to git's stdin (for --stdin and --stdin-paths). */
  input?: string;
  /** Exit codes that are not errors (for example 1 for `config --get` of a missing key). */
  allowExitCodes?: readonly number[];
}

export interface GitResult {
  stdout: string;
  exitCode: number;
}

/** Runs git in one repository. Injected, so tests can count or fake calls. */
export interface GitRunner {
  readonly root: string;
  run(args: readonly string[], options?: GitRunOptions): Promise<GitResult>;
}

/** git is not installed or not on PATH. */
export class GitNotFoundError extends Error {
  override readonly name = 'GitNotFoundError';
  constructor() {
    super('git was not found. Install git and make sure it is on your PATH.');
  }
}

/** The folder is not inside a git repository (exit code 4). */
export class NotAGitRepositoryError extends Error {
  override readonly name = 'NotAGitRepositoryError';
  readonly path: string;
  constructor(path: string) {
    super(`${path} is not inside a git repository. Run naur from a repository, or pass --repo.`);
    this.path = path;
  }
}

/** A git command failed. */
export class GitCommandError extends Error {
  override readonly name = 'GitCommandError';
  readonly args: readonly string[];
  readonly exitCode: number;
  readonly stderr: string;
  constructor(args: readonly string[], exitCode: number, stderr: string) {
    super(`git ${args.join(' ')} failed (exit ${exitCode}): ${stderr.trim()}`);
    this.args = args;
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

/**
 * Settings that change the output naur parses, reset for every command so the user's own git
 * config cannot break parsing: plain paths, no gpg output in `log`, no colour.
 *
 * `blame.ignoreRevsFile` is deliberately honoured: it lets formatting-only commits keep the
 * original author of each line. (It also cannot be cleared from the command line in git 2.45.)
 * A configured file that is missing makes blame fail; that is reported as BlameIgnoreRevsError.
 */
export const GIT_CONFIG_OVERRIDES: readonly string[] = [
  'core.quotepath=off',
  'log.showSignature=false',
  'color.ui=false',
];

/** blame.ignoreRevsFile names a file that does not exist, so git blame cannot run. */
export class BlameIgnoreRevsError extends Error {
  override readonly name = 'BlameIgnoreRevsError';
  constructor(stderr: string) {
    super(
      `git blame failed because blame.ignoreRevsFile points to a missing file (${stderr.trim()}). ` +
        'Create the file, or remove the setting with `git config --unset blame.ignoreRevsFile`.',
    );
  }
}

/** Runs a program without a shell; resolves with its exit code, stdout and stderr (UTF-8). */
function runProcess(
  program: string,
  args: readonly string[],
  input: string,
  env: NodeJS.ProcessEnv,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) =>
      resolve({
        exitCode: code ?? -1,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      }),
    );
    // git may exit before reading all of stdin (for example on a bad argument).
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/**
 * A GitRunner that runs the git binary. `root` must be the repository's top level, because
 * git prints status paths relative to it; use openRepository for any folder inside.
 */
export function createGitRunner(root: string): GitRunner {
  const config = GIT_CONFIG_OVERRIDES.flatMap((setting) => ['-c', setting]);
  const env = { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  return {
    root,
    async run(args, options = {}) {
      let result: { exitCode: number; stdout: string; stderr: string };
      try {
        result = await runProcess(
          'git',
          ['-C', root, ...config, ...args],
          options.input ?? '',
          env,
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new GitNotFoundError();
        throw error;
      }
      const { exitCode } = result;
      if (exitCode === 0 || options.allowExitCodes?.includes(exitCode)) {
        return { stdout: result.stdout, exitCode };
      }
      const stderr = result.stderr;
      if (/not a git repository|cannot change to/i.test(stderr)) {
        throw new NotAGitRepositoryError(root);
      }
      if (/could not open object name list/i.test(stderr)) throw new BlameIgnoreRevsError(stderr);
      throw new GitCommandError(args, exitCode, stderr);
    },
  };
}

/** A runner for the repository that contains `path`, rooted at its top level. */
export async function openRepository(path: string): Promise<GitRunner> {
  const { stdout } = await createGitRunner(path).run(['rev-parse', '--show-toplevel']);
  return createGitRunner(stdout.trim());
}
