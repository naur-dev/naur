import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BlameIgnoreRevsError,
  MarksError,
  NotAGitRepositoryError,
  parseMarks,
} from '@naur/attribution';
import { ConfigError } from '@naur/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CliError, exitCodeFor } from '../errors.ts';
import { ExitCode } from '../exit-codes.ts';
import { processIo } from '../io.ts';
import { createProgram } from '../program.ts';
import { parseTargetArgument } from './mark.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-mark-'));
const repo = join(work, 'repo');
afterAll(() => rmSync(work, { recursive: true, force: true }));

beforeAll(() => {
  mkdirSync(join(repo, 'src', 'gen'), { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '--quiet'], {
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(work, 'none') },
  });
  writeFileSync(
    join(repo, 'src', 'a.ts'),
    `${Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n')}\n`,
  );
  writeFileSync(join(repo, 'src', 'gen', 'g.ts'), 'generated\n');
});

/** Runs naur with captured output; returns the exit code the bin would use. */
async function naur(args: string[], cwd = repo) {
  let stdout = '';
  const program = createProgram({
    cwd,
    stdout: (t) => (stdout += t),
    stderr: () => {},
  }).configureOutput({
    writeOut: (t) => (stdout += t),
    writeErr: () => {},
  });
  try {
    await program.parseAsync(['node', 'naur', ...args]);
    return { stdout, exitCode: 0, error: undefined as unknown };
  } catch (error) {
    const code = (error as { exitCode?: number; code?: string }).code?.startsWith('commander.')
      ? (error as { exitCode: number }).exitCode
      : exitCodeFor(error);
    return { stdout, exitCode: code, error };
  }
}

const marksFile = () => readFileSync(join(repo, '.naur', 'marks.toml'), 'utf8');
const marks = () => parseMarks(marksFile());

describe('target arguments', () => {
  it('splits paths and line ranges, leaving Windows drive colons alone', () => {
    expect(parseTargetArgument('src/a.ts')).toEqual({ path: 'src/a.ts' });
    expect(parseTargetArgument('src/a.ts:12')).toEqual({ path: 'src/a.ts', lines: [12, 12] });
    expect(parseTargetArgument('src/a.ts:10-24')).toEqual({ path: 'src/a.ts', lines: [10, 24] });
    expect(parseTargetArgument('C:\\repo\\a.ts')).toEqual({ path: 'C:\\repo\\a.ts' });
    expect(parseTargetArgument('C:\\repo\\a.ts:3-4')).toEqual({
      path: 'C:\\repo\\a.ts',
      lines: [3, 4],
    });
    expect(() => parseTargetArgument('a.ts:5-2')).toThrow(/Invalid line range/);
    expect(() => parseTargetArgument('a.ts:0')).toThrow(/Invalid line range/);
  });
});

describe('naur mark / naur unmark', () => {
  it('marks a line range, a file and a folder, writing only .naur/marks.toml', async () => {
    const result = await naur(['mark', 'src/a.ts:2-4', '--agent', 'claude-code']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('Marked src/a.ts:2-4 as agent-written (claude-code).');
    expect(await naur(['mark', 'src/gen', '--agent'])).toMatchObject({ exitCode: 0 });
    expect(await naur(['mark', join(repo, 'src', 'gen', 'g.ts'), '--human'])).toMatchObject({
      exitCode: 0,
    });
    expect(marks()).toEqual([
      { path: 'src/a.ts', lines: [2, 4], author: 'agent', agent: 'claude-code' },
      { path: 'src/gen/', author: 'agent', agent: 'unknown-agent' },
      { path: 'src/gen/g.ts', author: 'human' },
    ]);
    const status = execFileSync(
      'git',
      ['-C', repo, 'status', '--porcelain', '--untracked-files=all'],
      {
        encoding: 'utf8',
      },
    );
    expect(status.split('\n').filter((l) => l.includes('.naur'))).toEqual(['?? .naur/marks.toml']);
  });

  it('resolves paths from a subfolder and from --repo', async () => {
    expect(await naur(['mark', 'a.ts:6', '--human'], join(repo, 'src'))).toMatchObject({
      exitCode: 0,
    });
    expect(await naur(['--repo', repo, 'mark', 'src/a.ts:7', '--human'], work)).toMatchObject({
      exitCode: 0,
    });
    expect(marks().filter((m) => m.path === 'src/a.ts' && m.author === 'human')).toEqual([
      { path: 'src/a.ts', lines: [6, 6], author: 'human' },
      { path: 'src/a.ts', lines: [7, 7], author: 'human' },
    ]);
  });

  it('unmarks ranges, whole-file lines and folders', async () => {
    await naur(['mark', 'src/a.ts', '--agent', 'codex']);
    expect(marks().filter((m) => m.path === 'src/a.ts')).toEqual([
      { path: 'src/a.ts', author: 'agent', agent: 'codex' },
    ]);
    const result = await naur(['unmark', 'src/a.ts:1-3']);
    expect(result.stdout).toContain('Unmarked src/a.ts:1-3.');
    expect(marks().filter((m) => m.path === 'src/a.ts')).toEqual([
      { path: 'src/a.ts', lines: [4, 10], author: 'agent', agent: 'codex' },
    ]);
    await naur(['unmark', 'src/gen/']);
    expect(marks().map((m) => m.path)).toEqual(['src/a.ts']);
    const none = await naur(['unmark', 'src/missing.ts']);
    expect(none).toMatchObject({ exitCode: 0 });
    expect(none.stdout).toContain('src/missing.ts had no marks');
  });

  it('prints JSON with --json', async () => {
    const result = await naur(['--json', 'mark', 'src/a.ts:1', '--human']);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.marked).toEqual([{ path: 'src/a.ts', lines: [1, 1] }]);
    expect(parsed.author).toBe('human');
    expect(parsed.marks).toEqual(marks());
  });

  it('rejects bad input with exit code 2 and outside a repository with exit code 4', async () => {
    const before = marksFile();
    for (const args of [
      ['mark', 'src/a.ts'],
      ['mark', 'src/a.ts', '--human', '--agent'],
      ['mark', 'src/a.ts', '--agent', 'gpt'],
      ['mark', 'src/nope.ts', '--human'],
      ['mark', 'src/gen:1-2', '--human'],
      ['mark', '../outside.ts', '--human'],
      ['mark', '.', '--human'],
    ]) {
      const result = await naur(args);
      expect(result.exitCode, args.join(' ')).toBe(ExitCode.InvalidConfiguration);
    }
    expect(marksFile()).toBe(before);

    const outside = join(work, 'plain');
    mkdirSync(outside);
    writeFileSync(join(outside, 'x.ts'), 'x\n');
    const result = await naur(['mark', 'x.ts', '--human'], outside);
    expect(result.exitCode).toBe(ExitCode.NotAGitRepository);
    expect(existsSync(join(outside, '.naur'))).toBe(false);
  });

  it('reports an invalid marks file with exit code 2', async () => {
    writeFileSync(
      join(repo, '.naur', 'marks.toml'),
      'schema_version = 1\n[[marks]]\npath = "../x"\nauthor = "human"\n',
    );
    expect((await naur(['mark', 'src/a.ts', '--human'])).exitCode).toBe(
      ExitCode.InvalidConfiguration,
    );
  });
});

describe('paths, notes and errors', () => {
  beforeAll(() => {
    rmSync(join(repo, '.naur'), { recursive: true, force: true });
  });

  it('stores the path as it is spelled on disk, whatever case was typed', async () => {
    const caseInsensitive = existsSync(join(repo, 'SRC', 'A.TS'));
    if (!caseInsensitive) return; // case-sensitive file system: a wrong case is a different file
    expect(await naur(['mark', 'SRC/A.TS:1', '--human'])).toMatchObject({ exitCode: 0 });
    expect(marks()).toEqual([{ path: 'src/a.ts', lines: [1, 1], author: 'human' }]);
    await naur(['unmark', 'src/a.ts']);
  });

  it('works from a symlinked or junctioned working folder', async () => {
    const link = join(work, 'link-to-repo');
    symlinkSync(repo, link, process.platform === 'win32' ? 'junction' : 'dir');
    expect(await naur(['mark', 'src/a.ts:2', '--human'], link)).toMatchObject({ exitCode: 0 });
    // Working folder through the link, path argument through the real folder.
    expect(
      await naur(['mark', join(repo, 'src', 'a.ts:3'), '--human'], join(link, 'src')),
    ).toMatchObject({ exitCode: 0 });
    expect(marks().map((m) => `${m.path}:${m.lines?.join('-')}`)).toEqual([
      'src/a.ts:2-2',
      'src/a.ts:3-3',
    ]);
    await naur(['unmark', 'src/a.ts']);
  });

  it('says when a broader mark still covers what was unmarked, or narrower marks still win', async () => {
    await naur(['mark', 'src/gen/g.ts', '--human']);
    const folder = await naur(['mark', 'src/', '--agent', 'codex']);
    expect(folder.stdout).toContain('1 more specific mark(s) inside still take priority');
    expect(folder.stdout).toContain('src/gen/g.ts (human-written)');

    const unmark = await naur(['unmark', 'src/a.ts']);
    expect(unmark.stdout).toContain('src/a.ts had no marks of its own.');
    expect(unmark.stdout).toContain(
      'src/a.ts is still covered by the mark src/ (agent-written, codex).',
    );

    await naur(['mark', 'src/a.ts', '--agent', 'cursor']);
    const split = await naur(['unmark', 'src/a.ts:4-5']);
    expect(split.stdout).toContain(
      'src/a.ts was marked as a whole file; it is now marked as src/a.ts:1-3 (agent-written, cursor), src/a.ts:6-10 (agent-written, cursor). Lines added later are not marked.',
    );
    const json = JSON.parse((await naur(['--json', 'unmark', 'src/a.ts:1'])).stdout);
    expect(json.notes).toEqual([
      'src/a.ts:1-1 is still covered by the mark src/ (agent-written, codex).',
    ]);
    expect(json.unmarked).toEqual([{ path: 'src/a.ts', lines: [1, 1] }]);
  });

  it('rejects a --repo folder that does not exist with exit code 2', async () => {
    const result = await naur(['--repo', join(work, 'missing'), 'mark', 'a.ts', '--human'], work);
    expect(result.exitCode).toBe(ExitCode.InvalidConfiguration);
    expect(String(result.error)).toContain('Check the path given to --repo');
  });

  it('prints nothing with --quiet', async () => {
    expect((await naur(['--quiet', 'mark', 'src/a.ts:9', '--human'])).stdout).toBe('');
    expect((await naur(['--quiet', 'unmark', 'src/a.ts:9'])).stdout).toBe('');
  });
});

describe('exit codes for errors', () => {
  it('maps named errors to the section 14 exit codes', () => {
    expect(exitCodeFor(new CliError('x', ExitCode.CoverageBelowMin))).toBe(3);
    expect(exitCodeFor(new NotAGitRepositoryError('/x'))).toBe(4);
    expect(exitCodeFor(new MarksError('x'))).toBe(2);
    expect(exitCodeFor(new ConfigError('x'))).toBe(2);
    expect(exitCodeFor(new BlameIgnoreRevsError('x'))).toBe(2);
    expect(exitCodeFor(new Error('x'))).toBe(1);
    expect(exitCodeFor('not an error')).toBe(1);
  });

  it('writes to the process streams by default', () => {
    const io = processIo();
    expect(io.cwd).toBe(process.cwd());
    expect(typeof io.stdout).toBe('function');
    expect(typeof io.stderr).toBe('function');
  });
});
