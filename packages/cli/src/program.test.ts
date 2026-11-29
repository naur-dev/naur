import { describe, expect, it } from 'vitest';
import packageJson from '../package.json' with { type: 'json' };
import { ExitCode } from './exit-codes.ts';
import { createProgram, version } from './program.ts';

const run = async (args: string[]) => {
  let stdout = '';
  const program = createProgram().configureOutput({
    writeOut: (s) => (stdout += s),
    writeErr: () => {},
  });
  let exitCode: number | undefined;
  try {
    await program.parseAsync(['node', 'naur', ...args]);
  } catch (error) {
    exitCode = (error as { exitCode?: number }).exitCode;
  }
  return { stdout, exitCode };
};

describe('naur CLI program', () => {
  it('reports the version from package.json', () => {
    expect(version).toBe(packageJson.version);
  });

  it('prints the version for --version and -V', async () => {
    for (const flag of ['--version', '-V']) {
      const { stdout, exitCode } = await run([flag]);
      expect(stdout.trim()).toBe(packageJson.version);
      expect(exitCode).toBe(0);
    }
  });

  it('describes itself in --help', async () => {
    const { stdout } = await run(['--help']);
    expect(stdout).toContain('Usage: naur');
    expect(stdout).toContain('Code coverage for human understanding.');
  });

  it('shows help when run without a command', async () => {
    const { stdout, exitCode } = await run([]);
    expect(stdout).toContain('Usage: naur');
    expect(exitCode).toBe(0);
  });

  it('declares the global flags from spec section 14', async () => {
    const { stdout } = await run(['--help']);
    for (const flag of ['--repo <path>', '--json', '--no-color', '--verbose', '--quiet']) {
      expect(stdout).toContain(flag);
    }
  });

  it('exits with code 2 (invalid configuration) on an unknown option', async () => {
    const { exitCode } = await run(['--definitely-not-a-flag']);
    expect(exitCode).toBe(ExitCode.InvalidConfiguration);
  });
});

describe('exit codes (spec section 14)', () => {
  it('match the documented values', () => {
    expect(ExitCode).toEqual({
      Success: 0,
      UnexpectedError: 1,
      InvalidConfiguration: 2,
      CoverageBelowMin: 3,
      NotAGitRepository: 4,
      NothingToMeasure: 5,
    });
  });
});
