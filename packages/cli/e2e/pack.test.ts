import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import packageJson from '../package.json' with { type: 'json' };

// Phase 0 acceptance: the packed CLI installs and its `naur` bin prints the version.
// Requires `pnpm -w build` first.
const cliDir = resolve(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'naur-pack-'));

// Run npm and pnpm through their JS entry points with this Node binary: no shell, same on every OS.
const npmCli = [
  join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
].find((candidate) => existsSync(candidate));
const run = (
  cli: string | undefined,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
) => {
  if (!cli) throw new Error(`package manager entry point not found next to ${process.execPath}`);
  return execFileSync(process.execPath, [cli, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
};
// `pnpm -w test:e2e` sets npm_execpath to pnpm (a native executable since pnpm 11, a JS file
// before). pnpm pack rewrites workspace:* dependencies; npm pack does not, so prefer pnpm and
// fall back to npm only when run outside pnpm.
const execPath = process.env.npm_execpath ?? '';
const isPnpm = /(^|[\\/])pnpm(\.exe|\.c?js)?$/i.test(execPath);
const pack = (dir: string) => {
  const args = ['pack', '--pack-destination', work];
  if (!isPnpm) return run(npmCli, args, dir);
  if (/\.c?js$/.test(execPath)) return run(execPath, args, dir);
  return execFileSync(execPath, args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
};

// The @naur/* packages the CLI depends on, directly or not. They are not on npm before the
// 1.0 release, so they are packed and installed from tarballs together with the CLI.
const packagesDir = resolve(cliDir, '..');
function workspaceDependencies(dir: string, found = new Set<string>()): Set<string> {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  for (const name of Object.keys(manifest.dependencies ?? {})) {
    if (!name.startsWith('@naur/')) continue;
    const depDir = join(packagesDir, name.slice('@naur/'.length));
    if (found.has(depDir)) continue;
    found.add(depDir);
    workspaceDependencies(depDir, found);
  }
  return found;
}

afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('packed naur CLI', () => {
  it('installs from the tarball, prints the version and measures a repository', () => {
    expect(isPnpm, `run through "pnpm -w test:e2e" (npm_execpath=${execPath})`).toBe(true);
    const deps = [...workspaceDependencies(cliDir)];
    for (const dir of [cliDir, ...deps]) pack(dir);
    const tarballs = readdirSync(work).filter((f) => f.endsWith('.tgz'));
    // The CLI's npm name is naur-cli; the command it installs is naur (checked below).
    expect(tarballs.filter((f) => /^naur-cli-\d/.test(f))).toHaveLength(1);
    expect(tarballs).toHaveLength(deps.length + 1);

    const app = join(work, 'app');
    mkdirSync(app);
    writeFileSync(join(app, 'package.json'), '{"private":true}\n');
    run(npmCli, ['install', '--no-audit', '--no-fund', ...tarballs.map((t) => join(work, t))], app);

    // npm exec runs the installed bin shim (naur / naur.cmd), so the bin mapping is tested too.
    const out = run(npmCli, ['exec', '--no', '--', 'naur', '--version'], app);
    expect(out.trim()).toBe(packageJson.version);

    // Phase 6: the installed CLI loads the grammars from the installed language packages and
    // measures a repository. Every folder an agent adapter or the data folder could read points
    // at a temporary home, so the user's own logs and learning data are not touched.
    const home = join(work, 'home');
    const repo = join(work, 'repo');
    mkdirSync(home);
    mkdirSync(join(repo, 'src'), { recursive: true });
    const env: NodeJS.ProcessEnv = { ...process.env, NAUR_NOW: '2026-11-30T12:00:00Z' };
    for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_DATA_HOME']) {
      env[name] = home;
    }
    env.CLAUDE_CONFIG_DIR = join(home, '.claude');
    env.CODEX_HOME = join(home, '.codex');
    env.COPILOT_HOME = join(home, '.copilot');
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', repo, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    git('init', '--quiet');
    writeFileSync(
      join(repo, 'src', 'sum.py'),
      'def total(values):\n    result = 0\n    for v in values:\n        result += v\n    return result\n',
    );
    git('add', '.');
    git(
      '-c',
      'user.name=Me',
      '-c',
      'user.email=me@example.com',
      'commit',
      '--quiet',
      '-m',
      'Add sum\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    );
    const status = JSON.parse(
      run(npmCli, ['exec', '--no', '--', 'naur', 'status', '--json', '--repo', repo], app, env),
    ) as { regions: { agent: number }; agents: string[]; coverage: number };
    expect(status.regions.agent).toBe(1);
    expect(status.agents).toEqual(['claude-code']);
    expect(status.coverage).toBe(0);
  });
});
