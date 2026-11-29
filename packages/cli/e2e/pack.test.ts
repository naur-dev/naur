import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
const pack = () => {
  const args = ['pack', '--pack-destination', work];
  if (!isPnpm) return run(npmCli, args, cliDir);
  if (/\.c?js$/.test(execPath)) return run(execPath, args, cliDir);
  return execFileSync(execPath, args, {
    cwd: cliDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
};

afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('packed naur CLI', () => {
  it('installs from the tarball and its bin prints the version', () => {
    expect(isPnpm, `run through "pnpm -w test:e2e" (npm_execpath=${execPath})`).toBe(true);
    pack();
    const tarballs = readdirSync(work).filter((f) => /^naur-.*\.tgz$/.test(f));
    expect(tarballs).toHaveLength(1);

    const app = join(work, 'app');
    mkdirSync(app);
    writeFileSync(join(app, 'package.json'), '{"private":true}\n');
    run(npmCli, ['install', '--no-audit', '--no-fund', join(work, tarballs[0] as string)], app);

    // npm exec runs the installed bin shim (naur / naur.cmd), so the bin mapping is tested too.
    const out = run(npmCli, ['exec', '--no', '--', 'naur', '--version'], app);
    expect(out.trim()).toBe(packageJson.version);
  });
});
