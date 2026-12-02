// Verifying mutants (spec section 10.1): run the related tests in a temporary worktree and
// classify the result.
//   killed   at least one test fails at runtime
//   rejected the build or type check fails, test collection fails, or the run times out
//   survived every test passes
// The mutant is written only into the worktree's copy of the file, and the original is put
// back after each run. The worktree is removed when the session closes.
import { mkdir, readdir, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { GitRunner } from '@naur/attribution';
import type { TestCommand } from '@naur/core';
import { findProgram, nodePackageBin, runProcess } from './process.ts';
import {
  parseCargoText,
  parseGoTestJson,
  parseJestJson,
  parseJUnit,
  parseTrx,
  type TestResult,
} from './results.ts';
import { createWorktree, removeWorktree, type Worktree } from './worktree.ts';

export type Verdict = 'killed' | 'rejected' | 'survived';

export interface RunOutcome {
  results: TestResult[];
  exitCode: number;
  timedOut: boolean;
  /** The last lines of output, for messages. */
  tail: string;
}

/** Classification of one run (section 10.1, step 4). */
export function classify(outcome: RunOutcome): Verdict | 'no-tests' {
  if (outcome.timedOut) return 'rejected';
  if (outcome.results.some((r) => r.status === 'failed')) return 'killed';
  // A test that could not run (a fixture or collection error) is a broken build, not a catch.
  if (outcome.results.some((r) => r.status === 'error')) return 'rejected';
  if (outcome.exitCode !== 0) return 'rejected';
  if (!outcome.results.some((r) => r.status === 'passed')) return 'no-tests';
  return 'survived';
}

/** A test runner could not be started (not installed, or not on PATH). */
export class TestRunnerNotFoundError extends Error {
  override readonly name = 'TestRunnerNotFoundError';
  constructor(program: string, runner: string) {
    super(
      `Cannot run ${runner} tests: "${program}" was not found. Install it, or set ` +
        '[tests].command in .naur/config.toml. Run "naur doctor" to check.',
    );
  }
}

const REPORT_DIR = '.naur-report';

/**
 * Environment for test runs in a worktree: no colours, no bytecode, build output inside the
 * worktree, no build servers left running, and no network (rule 4).
 */
export function testEnv(base: NodeJS.ProcessEnv, worktree: string): NodeJS.ProcessEnv {
  return {
    ...base,
    CI: '1',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    PYTHONDONTWRITEBYTECODE: '1',
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    DOTNET_NOLOGO: '1',
    MSBUILDDISABLENODEREUSE: '1',
    // Mutated builds never go to the user's target folder, even if they configured another.
    CARGO_TARGET_DIR: join(worktree, 'target'),
    CARGO_BUILD_TARGET_DIR: join(worktree, 'target'),
    CARGO_NET_OFFLINE: 'true',
    // Never re-use a cached test result, and never fetch modules.
    GOFLAGS: `${base.GOFLAGS ?? ''} -count=1`.trim(),
    GOPROXY: 'off',
    GIT_LFS_SKIP_SMUDGE: '1',
  };
}

/** NuGet's global packages folder: where `dotnet restore` reads packages without a network. */
function nugetPackages(env: NodeJS.ProcessEnv): string {
  return env.NUGET_PACKAGES ?? join(homedir(), '.nuget', 'packages');
}

async function findFiles(dir: string, match: (path: string) => boolean): Promise<string[]> {
  const found: string[] = [];
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink() || entry.name === '.git' || entry.name === 'node_modules') continue;
    if (entry.isDirectory()) found.push(...(await findFiles(path, match)));
    else if (match(path)) found.push(path);
  }
  return found;
}

/** Surefire reports: <module>/target/surefire-reports/TEST-*.xml. */
const isSurefire = (p: string) => {
  const parts = p.split(sep);
  return (
    parts.at(-2) === 'surefire-reports' &&
    parts.at(-3) === 'target' &&
    /^TEST-.*\.xml$/.test(parts.at(-1) ?? '')
  );
};
/** Gradle reports: <module>/build/test-results/<task>/TEST-*.xml. */
const isGradle = (p: string) => {
  const parts = p.split(sep);
  return (
    parts.at(-3) === 'test-results' &&
    parts.at(-4) === 'build' &&
    /^TEST-.*\.xml$/.test(parts.at(-1) ?? '')
  );
};

interface Invocation {
  program: string;
  args: string[];
  /** Reads the results after the run. */
  results: (stdout: string) => Promise<TestResult[]>;
  /** Removes reports a previous run left. */
  before: () => Promise<void>;
  /** Runs once per session before the first test run (dotnet: an offline restore). */
  setup?: { program: string; args: string[] };
}

/** Builds a run of `command` in the worktree, with structured output for its runner. */
async function invocation(
  command: TestCommand,
  root: string,
  worktree: string,
  files: readonly string[] | undefined,
  env: NodeJS.ProcessEnv,
): Promise<Invocation> {
  const argv = files && command.relatedArgv ? command.relatedArgv(files) : command.argv;
  const [first = '', ...rest] = argv;
  const reportDir = join(worktree, REPORT_DIR);
  const clearReports = async (): Promise<void> => {
    await rm(reportDir, { recursive: true, force: true });
    await mkdir(reportDir, { recursive: true });
  };
  const readText = (path: string) => readFile(path, 'utf8').catch(() => '');
  const resolve = async (program: string) => {
    const found = await findProgram(program, env);
    if (!found) throw new TestRunnerNotFoundError(program, command.runner);
    return found;
  };

  switch (command.runner) {
    case 'vitest':
    case 'jest': {
      const bin = await nodePackageBin(root, command.runner);
      if (!bin) throw new TestRunnerNotFoundError(`node_modules/${command.runner}`, command.runner);
      const report = join(reportDir, command.runner === 'vitest' ? 'junit.xml' : 'jest.json');
      // No caches outside the worktree: jest's transform cache would keep mutated modules in
      // the OS temp folder (rule 2). An empty related set is "no tests", not a failure.
      const extra =
        command.runner === 'vitest'
          ? [
              '--reporter=junit',
              `--outputFile=${report}`,
              '--cache=false',
              '--fsModuleCache=false',
              '--passWithNoTests',
            ]
          : [
              '--ci',
              '--json',
              `--outputFile=${report}`,
              '--no-cache',
              `--cacheDirectory=${join(reportDir, 'jest-cache')}`,
              '--passWithNoTests',
            ];
      return {
        program: process.execPath,
        args: [bin, ...rest, ...extra],
        before: clearReports,
        results: async () =>
          command.runner === 'vitest'
            ? parseJUnit(await readText(report))
            : parseJestJson(await readText(report)),
      };
    }
    case 'pytest': {
      const report = join(reportDir, 'junit.xml');
      return {
        program: await pythonFor(root, env),
        args: [...rest, `--junitxml=${report}`, '-p', 'no:cacheprovider', '-q'],
        before: clearReports,
        results: async () => parseJUnit(await readText(report), { errorIsFailure: false }),
      };
    }
    case 'go':
      return {
        program: await resolve(first),
        args: rest,
        before: async () => {},
        results: async (stdout) => parseGoTestJson(stdout),
      };
    case 'cargo':
      return {
        program: await resolve(first),
        args: [...rest, '--offline'],
        before: async () => {},
        results: async (stdout) => parseCargoText(stdout),
      };
    case 'maven':
    case 'gradle': {
      const isReport = command.runner === 'maven' ? isSurefire : isGradle;
      return {
        program: await resolve(first),
        // Offline (rule 4); no Gradle daemon left running after naur is done.
        args: [...rest, ...(command.runner === 'maven' ? ['-o'] : ['--offline', '--no-daemon'])],
        before: async () => {
          for (const f of await findFiles(worktree, isReport)) await rm(f, { force: true });
        },
        results: async () => {
          const out: TestResult[] = [];
          for (const f of await findFiles(worktree, isReport))
            out.push(...parseJUnit(await readText(f)));
          return out;
        },
      };
    }
    case 'dotnet': {
      const program = await resolve(first);
      // Build servers would outlive the run and lock worktree files.
      const noServers = ['-nodeReuse:false', '-p:UseSharedCompilation=false'];
      return {
        program,
        // Restore once, offline: packages come only from the local NuGet cache, and NuGet's
        // vulnerability audit (which downloads data) is off (rule 4).
        setup: {
          program,
          args: ['restore', '--source', nugetPackages(env), '-p:NuGetAudit=false', ...noServers],
        },
        args: [...rest, '--no-restore', '--results-directory', reportDir, ...noServers],
        before: clearReports,
        results: async () => {
          const out: TestResult[] = [];
          for (const f of await findFiles(reportDir, (p) => p.endsWith('.trx'))) {
            out.push(...parseTrx(await readText(f)));
          }
          return out;
        },
      };
    }
  }
}

/** The Python of the project's virtual environment if it has one, else python on PATH. */
async function pythonFor(root: string, env: NodeJS.ProcessEnv): Promise<string> {
  for (const venv of ['.venv', 'venv']) {
    for (const rel of ['Scripts/python.exe', 'bin/python']) {
      const candidate = join(root, venv, rel);
      if (await findProgram(candidate, env)) return candidate;
    }
  }
  const name = process.platform === 'win32' ? 'python' : 'python3';
  const found = (await findProgram(name, env)) ?? (await findProgram('python', env));
  if (!found) throw new TestRunnerNotFoundError(name, 'pytest');
  return found;
}

/**
 * The worktree folder matching `folder` in the repository. Both are compared as real paths,
 * because one spelling may go through a symlink (/var → /private/var on macOS) or a Windows
 * short name (RUNNER~1). A folder outside the repository maps to the worktree's root: tests
 * must never run in the user's own files.
 */
export async function worktreeFolder(
  root: string,
  folder: string,
  worktree: string,
): Promise<string> {
  const real = async (p: string) => realpath(p).catch(() => p);
  const rel = relative(await real(root), await real(folder));
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return worktree;
  return join(worktree, rel);
}

export interface SessionOptions {
  git: GitRunner;
  command: TestCommand;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
  /** Run only the tests related to the mutated file when the runner can ([tests].related_only). */
  relatedOnly?: boolean;
  /** Cancels the running test command (its whole process tree is killed). */
  signal?: AbortSignal;
}

/** A test run was cancelled (Ctrl+C). */
export class RunCancelledError extends Error {
  override readonly name = 'RunCancelledError';
  constructor() {
    super('The test run was cancelled.');
  }
}

/** A worktree and a test command, for one job of `naur prepare`. Close it in `finally`. */
export class TestSession {
  private readonly options: SessionOptions;
  readonly worktree: Worktree;
  private setupDone = false;
  /** The modification time given to the next written file: strictly increasing. */
  private clock = Math.floor(Date.now() / 1000);

  private constructor(options: SessionOptions, worktree: Worktree) {
    this.options = options;
    this.worktree = worktree;
  }

  static async open(options: SessionOptions): Promise<TestSession> {
    return new TestSession(options, await createWorktree(options.git));
  }

  /** Runs the tests related to `files` (repo-relative), or the full suite. */
  async run(files?: readonly string[]): Promise<RunOutcome> {
    const { git, command, timeoutMs, signal } = this.options;
    const env = testEnv(this.options.env ?? process.env, this.worktree.path);
    const cwd = await worktreeFolder(git.root, command.cwd, this.worktree.path);
    const related = this.options.relatedOnly === false ? undefined : files;
    const call = await invocation(command, git.root, this.worktree.path, related, env);
    const options = { cwd, env, timeoutMs, ...(signal ? { signal } : {}) };
    if (call.setup && !this.setupDone) {
      await runProcess(call.setup.program, call.setup.args, options);
      this.setupDone = true;
    }
    await call.before();
    const result = await runProcess(call.program, call.args, options);
    if (result.aborted) throw new RunCancelledError();
    const output = `${result.stdout}\n${result.stderr}`;
    return {
      results: await call.results(result.stdout),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      tail: output.split('\n').slice(-30).join('\n'),
    };
  }

  /**
   * Writes a file in the worktree with a modification time later than any before it, so an
   * incremental build (Cargo, MSBuild, Maven) always sees the change, even on file systems
   * with coarse timestamps.
   */
  private async write(path: string, text: string): Promise<void> {
    await writeFile(path, text, 'utf8');
    this.clock = Math.max(this.clock + 2, Math.floor(Date.now() / 1000));
    await utimes(path, this.clock, this.clock);
  }

  /**
   * Writes `mutant` over the worktree copy of `file`, runs the related tests, and puts the
   * original back, even if the run fails.
   */
  async runMutant(file: string, mutant: string, related?: readonly string[]): Promise<RunOutcome> {
    const path = join(this.worktree.path, file);
    const original = await readFile(path, 'utf8');
    await this.write(path, mutant);
    try {
      return await this.run(related);
    } finally {
      await this.write(path, original);
    }
  }

  async close(): Promise<void> {
    await removeWorktree(this.options.git, this.worktree);
  }
}
