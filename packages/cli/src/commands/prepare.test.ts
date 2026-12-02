import { DEFAULT_CONFIG } from '@naur/core';
import { describe, expect, it } from 'vitest';
import { CliError } from '../errors.ts';
import { configuredCommand, decodeUtf8, drillsPerSession, RUNNER_LANGUAGES } from './prepare.ts';

describe('naur prepare helpers', () => {
  it('builds a test command from [tests].command, naming a runner naur can read', () => {
    expect(configuredCommand('pnpm vitest run', '/r')).toEqual({
      runner: 'vitest',
      cwd: '/r',
      argv: ['vitest', 'run'],
    });
    expect(configuredCommand('python -m pytest -x', '/r')).toEqual({
      runner: 'pytest',
      cwd: '/r',
      argv: ['python', '-m', 'pytest', '-x'],
    });
    expect(configuredCommand('mvn.cmd -q test', '/r').runner).toBe('maven');
    expect(() => configuredCommand('make test', '/r')).toThrow(CliError);
  });

  it('uses a configured runner only for its own languages', () => {
    expect(RUNNER_LANGUAGES.vitest).toEqual(['ts', 'js']);
    expect(RUNNER_LANGUAGES.pytest).not.toContain('ts');
    expect(RUNNER_LANGUAGES.dotnet).toEqual(['csharp']);
  });

  it('prepares one drill a minute of a session', () => {
    expect(drillsPerSession(DEFAULT_CONFIG)).toBe(5);
    expect(
      drillsPerSession({
        ...DEFAULT_CONFIG,
        drills: { ...DEFAULT_CONFIG.drills, session_minutes: 0.2 },
      }),
    ).toBe(1);
  });

  it('reads only files that are valid UTF-8', () => {
    expect(decodeUtf8(new TextEncoder().encode('café'))).toBe('café');
    expect(decodeUtf8(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBeUndefined(); // Latin-1 "café"
  });
});
