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
const run = (cli: string | undefined, args: string[], cwd: string) => {
  if (!cli) throw new Error(`package manager entry point not found next to ${process.execPath}`);
  return execFileSync(process.execPath, [cli, ...args], {
    cwd,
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
  it('installs from the tarball and its bin prints the version', () => {
    expect(isPnpm, `run through "pnpm -w test:e2e" (npm_execpath=${execPath})`).toBe(true);
    const deps = [...workspaceDependencies(cliDir)];
    for (const dir of [cliDir, ...deps]) pack(dir);
    const tarballs = readdirSync(work).filter((f) => f.endsWith('.tgz'));
    expect(tarballs.filter((f) => /^naur-\d/.test(f))).toHaveLength(1);
    expect(tarballs).toHaveLength(deps.length + 1);

    const app = join(work, 'app');
    mkdirSync(app);
    writeFileSync(join(app, 'package.json'), '{"private":true}\n');
    run(npmCli, ['install', '--no-audit', '--no-fund', ...tarballs.map((t) => join(work, t))], app);

    // npm exec runs the installed bin shim (naur / naur.cmd), so the bin mapping is tested too.
    const out = run(npmCli, ['exec', '--no', '--', 'naur', '--version'], app);
    expect(out.trim()).toBe(packageJson.version);
  });
});
