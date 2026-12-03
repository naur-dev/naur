import { type CallGraph, DEFAULT_CONFIG } from '@naur/core';
import { describe, expect, it } from 'vitest';
import { CliError } from '../errors.ts';
import type { FileRegions } from '../measure/regions.ts';
import {
  configuredCommand,
  decodeUtf8,
  drillsPerSession,
  RUNNER_LANGUAGES,
  regionAssertions,
  regionLiteralAssertions,
} from './prepare.ts';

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

describe('literal assertions per region', () => {
  const assertion = (line: number, name: string) => ({
    line,
    test: 'clamp > works',
    call: `${name}(1)`,
    callee: { name },
    args: [1],
    expected: 1,
    expectedText: '1',
  });
  const entry = (assertions: ReturnType<typeof assertion>[]) =>
    ({ assertions }) as unknown as FileRegions;
  const scanned = [
    { file: 'src/a.test.ts', lang: 'ts' as const, isTest: true },
    { file: 'src/a.ts', lang: 'ts' as const, isTest: false },
  ];
  const extracted = new Map([
    // clamp is resolved; ghost is not; the source file's own "assertion" is ignored.
    ['src/a.test.ts', entry([assertion(3, 'clamp'), assertion(4, 'ghost')])],
    ['src/a.ts', entry([assertion(9, 'clamp')])],
  ]);
  const graph = {
    calls: [
      { file: 'src/a.test.ts', line: 3, name: 'clamp', status: 'internal', callee: 'R1' },
      { file: 'src/a.test.ts', line: 4, name: 'ghost', status: 'ambiguous' },
      { file: 'src/a.ts', line: 9, name: 'clamp', status: 'internal', callee: 'R1' },
    ],
  } as unknown as Pick<CallGraph, 'calls'>;

  it('maps each resolved assertion in a test file to the region it calls', () => {
    const full = regionLiteralAssertions(scanned, extracted, graph);
    expect([...full.keys()]).toEqual(['R1']);
    expect(full.get('R1')).toEqual([
      { ...assertion(3, 'clamp'), key: 'src/a.test.ts:3', lang: 'ts' },
    ]);
    // What prepare keeps for received values: key, test, expected value and language.
    expect(regionAssertions(scanned, extracted, graph).get('R1')).toEqual([
      { key: 'src/a.test.ts:3', test: 'clamp > works', expected: 1, lang: 'ts' },
    ]);
  });
});
