import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import packageJson from '../../package.json' with { type: 'json' };
import { ExitCode } from '../exit-codes.ts';

// Runs the real bin entry from source (Node type stripping), the same path as `pnpm naur`.
const bin = resolve(import.meta.dirname, 'naur.ts');
const naur = (...args: string[]) =>
  spawnSync(process.execPath, ['--conditions=source', bin, ...args], {
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });

describe('naur bin', () => {
  it('prints the version and exits 0', () => {
    const result = naur('--version');
    expect(result.stdout.trim()).toBe(packageJson.version);
    expect(result.status).toBe(ExitCode.Success);
  });

  it('exits 2 (invalid configuration) on an unknown option', () => {
    const result = naur('--definitely-not-a-flag');
    expect(result.stderr).toContain("unknown option '--definitely-not-a-flag'");
    expect(result.status).toBe(ExitCode.InvalidConfiguration);
  });

  it('exits 2 on an unknown command', () => {
    expect(naur('definitely-not-a-command').status).toBe(ExitCode.InvalidConfiguration);
  });
});
