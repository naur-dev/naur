// The worktree runner never touches the user's working tree, keeps linked dependency folders
// intact when it removes a worktree, and cleans up worktrees a crashed run left behind
// (spec section 13, rules 5 and 7).
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRepository } from '@naur/attribution';
import type { TestCommand } from '@naur/core';
import { afterAll, describe, expect, it } from 'vitest';
import { classify, TestSession, worktreeFolder } from './verify.ts';
import {
  cleanupStaleWorktrees,
  createWorktree,
  NoCommitsError,
  removeWorktree,
  staleWorktrees,
  WORKTREE_PREFIX,
} from './worktree.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-worktree-test-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-C', cwd, '-c', 'user.email=me@example.com', '-c', 'user.name=Me', ...args],
    {
      encoding: 'utf8',
    },
  );

function repo(name: string): string {
  const root = join(work, name);
  mkdirSync(join(root, 'src'), { recursive: true });
  git(root, 'init', '--quiet');
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(root, 'src', 'a.js'), 'export const a = 1;\n');
  writeFileSync(join(root, 'src', 'gone.js'), 'export const gone = 1;\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'init');
  // Installed dependencies, and uncommitted work: a change, a new file and a deletion.
  mkdirSync(join(root, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(root, 'node_modules', 'dep', 'index.js'), 'module.exports = 42;\n');
  writeFileSync(join(root, 'src', 'a.js'), 'export const a = 2;\n');
  writeFileSync(join(root, 'src', 'new.js'), 'export const n = 3;\n');
  rmSync(join(root, 'src', 'gone.js'));
  return root;
}

describe('temporary worktrees', () => {
  it('match the working tree, link dependencies, and leave both intact when removed', async () => {
    const root = repo('match');
    const runner = await openRepository(root);
    const statusBefore = git(root, 'status', '--porcelain');
    const worktree = await createWorktree(runner);
    expect(worktree.path.split(/[\\/]/).at(-1)?.startsWith(WORKTREE_PREFIX)).toBe(true);
    // Real paths: the temp folder may be reached through a symlink or a Windows short name.
    expect(worktree.path.startsWith(join(realpathSync.native(work), '..'))).toBe(true);
    expect(readFileSync(join(worktree.path, 'src', 'a.js'), 'utf8')).toBe('export const a = 2;\n');
    expect(readFileSync(join(worktree.path, 'src', 'new.js'), 'utf8')).toBe(
      'export const n = 3;\n',
    );
    expect(existsSync(join(worktree.path, 'src', 'gone.js'))).toBe(false);
    expect(readFileSync(join(worktree.path, 'node_modules', 'dep', 'index.js'), 'utf8')).toContain(
      '42',
    );

    await removeWorktree(runner, worktree);
    expect(existsSync(worktree.path)).toBe(false);
    // The linked folder behind the worktree's node_modules is still there.
    expect(readFileSync(join(root, 'node_modules', 'dep', 'index.js'), 'utf8')).toContain('42');
    expect(git(root, 'status', '--porcelain')).toBe(statusBefore);
    expect(git(root, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
  });

  it('removes worktrees a crashed run left behind, keeping linked folders', async () => {
    const root = repo('crash');
    const runner = await openRepository(root);
    // A run that "crashed": its worktree was never removed.
    const left = await createWorktree(runner);
    // While its owner (this process) runs, it is not stale: a second prepare leaves it alone.
    expect(await staleWorktrees(runner)).toEqual([]);
    // The owner "crashed": a process that has exited.
    const dead = spawnSync(process.execPath, ['-e', '0']).pid;
    const recordPath = join(left.path, '.naur-worktree.json');
    const record = JSON.parse(readFileSync(recordPath, 'utf8')) as { pid: number };
    writeFileSync(recordPath, JSON.stringify({ ...record, pid: dead }));
    expect(await staleWorktrees(runner)).toHaveLength(1);
    expect(await cleanupStaleWorktrees(runner)).toBe(1);
    expect(existsSync(left.path)).toBe(false);
    expect(await staleWorktrees(runner)).toEqual([]);
    expect(readFileSync(join(root, 'node_modules', 'dep', 'index.js'), 'utf8')).toContain('42');
  });

  it('gives tools a node_modules of their own and links workspace packages to the worktree', async () => {
    const root = repo('mirror');
    // A workspace package, linked from node_modules the way pnpm and yarn do it.
    mkdirSync(join(root, 'packages', 'lib'), { recursive: true });
    writeFileSync(join(root, 'packages', 'lib', 'package.json'), '{"name":"@me/lib"}');
    writeFileSync(join(root, 'packages', 'lib', 'index.js'), 'export const lib = 1;\n');
    mkdirSync(join(root, 'node_modules', '@me'), { recursive: true });
    symlinkSync(
      join(root, 'packages', 'lib'),
      join(root, 'node_modules', '@me', 'lib'),
      'junction',
    );
    const runner = await openRepository(root);
    const worktree = await createWorktree(runner);
    try {
      // A cache a tool writes into node_modules lands in the worktree, not the user's folder.
      writeFileSync(join(worktree.path, 'node_modules', '.vite-temp'), 'cache');
      expect(existsSync(join(root, 'node_modules', '.vite-temp'))).toBe(false);
      // Third-party packages are the user's; the workspace package is the worktree's copy.
      expect(realpathSync.native(join(worktree.path, 'node_modules', 'dep'))).toBe(
        realpathSync.native(join(root, 'node_modules', 'dep')),
      );
      expect(realpathSync.native(join(worktree.path, 'node_modules', '@me', 'lib'))).toBe(
        realpathSync.native(join(worktree.path, 'packages', 'lib')),
      );
    } finally {
      await removeWorktree(runner, worktree);
    }
    expect(readFileSync(join(root, 'packages', 'lib', 'index.js'), 'utf8')).toContain('lib = 1');
    expect(readFileSync(join(root, 'node_modules', 'dep', 'index.js'), 'utf8')).toContain('42');
  });

  it('does not run repository hooks when checking out', async () => {
    const root = repo('hooks');
    const marker = join(work, 'hook-ran');
    mkdirSync(join(root, '.git', 'hooks'), { recursive: true });
    const hook = join(root, '.git', 'hooks', 'post-checkout');
    writeFileSync(hook, `#!/bin/sh\necho ran > "${marker.replace(/\\/g, '/')}"\n`, { mode: 0o755 });
    const runner = await openRepository(root);
    const worktree = await createWorktree(runner);
    await removeWorktree(runner, worktree);
    expect(existsSync(marker)).toBe(false);
  });

  it('refuses to remove a folder that is not a naur worktree', async () => {
    const root = repo('refuse');
    const runner = await openRepository(root);
    await expect(removeWorktree(runner, { path: root })).rejects.toThrow(/not a naur worktree/);
    expect(existsSync(join(root, 'src', 'a.js'))).toBe(true);
  });

  it('needs a commit to check out', async () => {
    const root = join(work, 'empty');
    mkdirSync(root);
    git(root, 'init', '--quiet');
    await expect(createWorktree(await openRepository(root))).rejects.toThrow(NoCommitsError);
  });
});

describe('worktreeFolder', () => {
  it('maps a folder into the worktree whatever its spelling, and never outside it', async () => {
    const real = join(work, 'spelled');
    mkdirSync(join(real, 'pkg'), { recursive: true });
    const alias = join(work, 'alias');
    symlinkSync(real, alias, 'junction');
    // The repository named through a link, its folder through the real path (macOS /var).
    expect(await worktreeFolder(alias, join(real, 'pkg'), '/wt')).toBe(join('/wt', 'pkg'));
    expect(await worktreeFolder(real, real, '/wt')).toBe('/wt');
    // A folder outside the repository falls back to the worktree root.
    expect(await worktreeFolder(real, work, '/wt')).toBe('/wt');
  });
});

describe('test sessions', () => {
  it('writes a mutant only in the worktree, restores it, and classifies the run', async () => {
    const root = repo('session');
    // A tiny "test runner": a Node script naur runs through the vitest path, as `node <bin>`.
    mkdirSync(join(root, 'node_modules', 'vitest'), { recursive: true });
    writeFileSync(
      join(root, 'node_modules', 'vitest', 'package.json'),
      JSON.stringify({ name: 'vitest', bin: { vitest: 'run.mjs' } }),
    );
    writeFileSync(
      join(root, 'node_modules', 'vitest', 'run.mjs'),
      [
        "import { readFileSync, writeFileSync } from 'node:fs';",
        "const out = process.argv.find((a) => a.startsWith('--outputFile=')).slice(13);",
        "const ok = readFileSync('src/a.js', 'utf8').includes('a = 2');",
        'writeFileSync(out, `<testsuite><testcase classname="a" name="is two">${ok ? \'\' : \'<failure/>\'}</testcase></testsuite>`);',
        'process.exit(ok ? 0 : 1);',
      ].join('\n'),
    );
    const runner = await openRepository(root);
    const command: TestCommand = { runner: 'vitest', cwd: root, argv: ['vitest', 'run'] };
    const session = await TestSession.open({ git: runner, command, timeoutMs: 30_000 });
    try {
      expect(classify(await session.run())).toBe('survived');
      const killed = await session.runMutant('src/a.js', 'export const a = 3;\n');
      expect(classify(killed)).toBe('killed');
      expect(killed.results).toEqual([{ name: 'a > is two', status: 'failed' }]);
      // The original is back in the worktree, and the user's file never changed.
      expect(readFileSync(join(session.worktree.path, 'src', 'a.js'), 'utf8')).toBe(
        'export const a = 2;\n',
      );
      expect(readFileSync(join(root, 'src', 'a.js'), 'utf8')).toBe('export const a = 2;\n');
    } finally {
      await session.close();
    }
    expect(existsSync(session.worktree.path)).toBe(false);
  });

  it('classifies timeouts and build errors as rejected, and empty runs as no tests', () => {
    const base = { results: [], exitCode: 0, timedOut: false, tail: '' };
    expect(classify({ ...base, timedOut: true })).toBe('rejected');
    expect(classify({ ...base, exitCode: 1 })).toBe('rejected');
    expect(classify(base)).toBe('no-tests');
    expect(classify({ ...base, exitCode: 1, results: [{ name: 't', status: 'failed' }] })).toBe(
      'killed',
    );
  });
});
