import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { blameFile, isUncommitted, parseBlamePorcelain, UNCOMMITTED } from './blame.ts';
import { parseLog, readCommits } from './log.ts';
import {
  firstCommitSha,
  headBlobs,
  headCommit,
  lsFiles,
  parseLsTree,
  parseStatus,
  pathsTouchedBetween,
  remoteUrl,
  repoRoot,
  workingBlobs,
  workingTreeStatus,
} from './repo.ts';
import {
  BlameIgnoreRevsError,
  createGitRunner,
  GitCommandError,
  NotAGitRepositoryError,
  openRepository,
} from './run.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-git-'));

/**
 * One spelling for a folder, to compare with what git prints: symlinks resolved (macOS
 * /var -> /private/var), long names (Windows RUNNER~1 -> runneradmin), "/" separators.
 */
const canonical = (path: string) => realpathSync.native(path).replace(/\\/g, '/').toLowerCase();
afterAll(() => rmSync(work, { recursive: true, force: true }));

const git = (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(work, 'none'),
      GIT_AUTHOR_NAME: 'A',
      GIT_AUTHOR_EMAIL: 'a@example.com',
      GIT_COMMITTER_NAME: 'A',
      GIT_COMMITTER_EMAIL: 'a@example.com',
      ...env,
    },
  });

function newRepo(name: string): string {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '--quiet', '--initial-branch=main']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  return dir;
}

describe('parsers', () => {
  it('parses blame --line-porcelain, including uncommitted lines', () => {
    const sha = 'a'.repeat(40);
    const out = [
      `${sha} 1 1 2`,
      'author Alice',
      'author-mail <alice@example.com>',
      'author-time 100',
      'author-tz +0000',
      'committer Alice',
      'committer-mail <alice@example.com>',
      'committer-time 200',
      'committer-tz +0000',
      'summary first',
      'filename a.ts',
      '\tline one',
      `${UNCOMMITTED} 2 2 1`,
      'author Not Committed Yet',
      'author-mail <not.committed.yet>',
      'author-time 300',
      'committer-time 300',
      'filename a.ts',
      '\t',
      '',
    ].join('\n');
    expect(parseBlamePorcelain(out)).toEqual([
      {
        line: 1,
        commit: sha,
        authorName: 'Alice',
        authorEmail: 'alice@example.com',
        authorTime: 100,
        committerTime: 200,
      },
      {
        line: 2,
        commit: UNCOMMITTED,
        authorName: 'Not Committed Yet',
        authorEmail: 'not.committed.yet',
        authorTime: 300,
        committerTime: 300,
      },
    ]);
  });

  it('parses log records with multi-line messages and CRLF', () => {
    const out = `${'b'.repeat(40)}\x1fBob\x1fbob@example.com\x1f42\x1fSubject\r\n\r\nCo-authored-by: X <x@y>\r\n\x1e\n${'c'.repeat(40)}\x1fC\x1fc@example.com\x1f43\x1fOne line\n\x1e\n`;
    expect(parseLog(out)).toEqual([
      {
        sha: 'b'.repeat(40),
        authorName: 'Bob',
        authorEmail: 'bob@example.com',
        committerTime: 42,
        message: 'Subject\n\nCo-authored-by: X <x@y>',
      },
      {
        sha: 'c'.repeat(40),
        authorName: 'C',
        authorEmail: 'c@example.com',
        committerTime: 43,
        message: 'One line',
      },
    ]);
  });

  it('parses ls-tree and skips submodules', () => {
    const out = `100644 blob ${'1'.repeat(40)}\ta b.ts\x00160000 commit ${'2'.repeat(40)}\tsub\x00`;
    const tree = parseLsTree(out);
    expect([...tree.blobs]).toEqual([['a b.ts', '1'.repeat(40)]]);
    expect([...tree.gitlinks]).toEqual(['sub']);
  });

  it('parses blame headers of SHA-256 repositories', () => {
    const sha = 'd'.repeat(64);
    const zero = '0'.repeat(64);
    const out = `${sha} 1 1 1\nauthor A\n\tx\n${zero} 2 2 1\nauthor B\n\ty\n`;
    const lines = parseBlamePorcelain(out);
    expect(lines.map((l) => l.commit)).toEqual([sha, zero]);
    expect(isUncommitted(zero)).toBe(true);
    expect(isUncommitted(UNCOMMITTED)).toBe(true);
    expect(isUncommitted(sha)).toBe(false);
  });

  it('parses status: changes, renames, deletions and untracked files', () => {
    const out = [
      ' M a.ts',
      'A  b.ts',
      'R  new.ts',
      'old.ts',
      ' D gone.ts',
      'D  staged-gone.ts',
      '?? new dir/c.ts',
      '?? nested-repo/',
      ' M submodule',
      '',
    ].join('\x00');
    const status = parseStatus(out);
    expect([...status.changed].sort()).toEqual([
      'a.ts',
      'b.ts',
      'new dir/c.ts',
      'new.ts',
      'submodule',
    ]);
    expect([...status.deleted].sort()).toEqual(['gone.ts', 'old.ts', 'staged-gone.ts']);
    expect([...status.renames]).toEqual([['new.ts', 'old.ts']]);
  });
});

describe('git runner and repository queries', () => {
  it('reports a folder outside any repository with NotAGitRepositoryError', async () => {
    const outside = join(work, 'not-a-repo');
    mkdirSync(outside);
    await expect(
      createGitRunner(outside).run(['rev-parse', '--show-toplevel']),
    ).rejects.toBeInstanceOf(NotAGitRepositoryError);
  });

  it('reports other failures with GitCommandError', async () => {
    const repo = newRepo('fail');
    await expect(createGitRunner(repo).run(['cat-file', '-p', 'nope'])).rejects.toBeInstanceOf(
      GitCommandError,
    );
  });

  it('handles a repository without commits', async () => {
    const repo = newRepo('empty');
    const runner = createGitRunner(repo);
    expect(await headCommit(runner)).toBeUndefined();
    expect(await headBlobs(runner)).toEqual(new Map());
    expect(await firstCommitSha(runner)).toBeUndefined();
    expect(await remoteUrl(runner)).toBeUndefined();
  });

  it('lists files, blobs, status, identity and commits of a real repository', async () => {
    const repo = newRepo('real');
    writeFileSync(join(repo, 'a.ts'), 'one\n');
    writeFileSync(join(repo, '.gitignore'), 'ignored.ts\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '--quiet', '-m', 'first\n\nbody line']);
    git(repo, ['remote', 'add', 'origin', 'git@github.com:naur-dev/naur.git']);
    writeFileSync(join(repo, 'a.ts'), 'one\ntwo\n');
    writeFileSync(join(repo, 'new file.ts'), 'x\n');
    writeFileSync(join(repo, 'ignored.ts'), 'x\n');

    const runner = createGitRunner(repo);
    expect(canonical(await repoRoot(runner))).toBe(canonical(repo));
    expect(await lsFiles(runner)).toEqual(['.gitignore', 'a.ts', 'new file.ts']);
    const head = await headCommit(runner);
    expect(head).toMatch(/^[0-9a-f]{40}$/);
    expect(await firstCommitSha(runner)).toBe(head);
    expect(await remoteUrl(runner)).toBe('git@github.com:naur-dev/naur.git');
    expect([...(await headBlobs(runner)).keys()]).toEqual(['.gitignore', 'a.ts']);
    const status = await workingTreeStatus(runner);
    expect([...status.changed].sort()).toEqual(['a.ts', 'new file.ts']);
    const blobs = await workingBlobs(runner, ['a.ts', 'new file.ts']);
    expect(blobs.get('a.ts')).toBe(git(repo, ['hash-object', 'a.ts']).trim());
    expect(await workingBlobs(runner, [])).toEqual(new Map());

    const commits = await readCommits(runner, [head as string]);
    expect(commits.get(head as string)).toMatchObject({
      authorName: 'A',
      authorEmail: 'a@example.com',
      message: 'first\n\nbody line',
    });
    expect(await readCommits(runner, [])).toEqual(new Map());
  });

  it('is not thrown off by user git config that changes output', async () => {
    const repo = newRepo('hostile-config');
    writeFileSync(join(repo, 'a.ts'), 'one\ntwo\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '--quiet', '-m', 'first']);
    // Settings that would add gpg lines or colour codes to the output naur parses.
    git(repo, ['config', 'log.showSignature', 'true']);
    git(repo, ['config', 'color.ui', 'always']);
    const runner = createGitRunner(repo);
    const head = (await headCommit(runner)) as string;
    expect((await blameFile(runner, 'a.ts')).map((l) => l.commit)).toEqual([head, head]);
    expect((await readCommits(runner, [head])).get(head)?.message).toBe('first');

    // A missing ignore-revs file makes git blame fail: reported with a named, actionable error.
    git(repo, ['config', 'blame.ignoreRevsFile', '.git-blame-ignore-revs-missing']);
    await expect(blameFile(runner, 'a.ts')).rejects.toBeInstanceOf(BlameIgnoreRevsError);
    await expect(blameFile(runner, 'a.ts')).rejects.toThrow(/git config --unset/);
  });

  it('opens a repository from a subfolder at its top level', async () => {
    const repo = newRepo('subfolder');
    mkdirSync(join(repo, 'pkg', 'src'), { recursive: true });
    writeFileSync(join(repo, 'pkg', 'src', 's.ts'), 'x\n');
    const runner = await openRepository(join(repo, 'pkg', 'src'));
    expect(canonical(runner.root)).toBe(canonical(repo));
    expect(await lsFiles(runner)).toEqual(['pkg/src/s.ts']);
    await expect(openRepository(join(work, 'does-not-exist'))).rejects.toBeInstanceOf(
      NotAGitRepositoryError,
    );
  });

  it('lists the paths touched between two commits, also after an amend', async () => {
    const repo = newRepo('history');
    writeFileSync(join(repo, 'a.ts'), 'a\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '--quiet', '-m', 'a']);
    const runner = createGitRunner(repo);
    const first = (await headCommit(runner)) as string;
    writeFileSync(join(repo, 'b.ts'), 'b\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '--quiet', '-m', 'b']);
    const second = (await headCommit(runner)) as string;
    expect(await pathsTouchedBetween(runner, first, first)).toEqual(new Set());
    expect(await pathsTouchedBetween(runner, first, second)).toEqual(new Set(['b.ts']));
    git(repo, ['commit', '--quiet', '--amend', '-m', 'b, reworded']);
    const amended = (await headCommit(runner)) as string;
    // The old and the new commit both touched b.ts; a.ts is shared history.
    expect(await pathsTouchedBetween(runner, second, amended)).toEqual(new Set(['b.ts']));
    expect(await pathsTouchedBetween(runner, 'f'.repeat(40), amended)).toBeUndefined();
  });
});
