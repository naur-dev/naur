import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  isFresh,
  MUTANTS_CACHE_DIR,
  type RegionMutants,
  readRegionMutants,
  regionTextHash,
  writeRegionMutants,
} from './cache.ts';
import { goZero, type Mutation, plusOne, rustZero } from './mutate/engine.ts';
import { tryOrder } from './prepare.ts';
import { testEnv } from './runner/verify.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-cache-test-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const ID = 'a'.repeat(40);
const entry = (overrides: Partial<RegionMutants> = {}): RegionMutants => ({
  schemaVersion: 1,
  regionId: ID,
  file: 'src/a.ts',
  textHash: 'h1',
  baseline: 'passed',
  passingTests: ['t > a', 't > b'],
  mutants: [{ id: 'boundary:10:11:0', status: 'killed', failingTests: ['t > a'] }],
  verifiedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

describe('mutant cache', () => {
  it('writes and reads an entry for the same region text only', async () => {
    await writeRegionMutants(work, entry());
    expect(await readRegionMutants(work, ID, 'h1')).toEqual(entry());
    expect(await readRegionMutants(work, ID, 'h2')).toBeUndefined();
    expect(await readRegionMutants(work, 'b'.repeat(40), 'h1')).toBeUndefined();
  });

  it('holds IDs, verdicts and test names, never source text', async () => {
    await writeRegionMutants(work, entry());
    const text = readFileSync(join(work, MUTANTS_CACHE_DIR, `${ID}.json`), 'utf8');
    expect(Object.keys(JSON.parse(text)).sort()).toEqual([
      'baseline',
      'file',
      'mutants',
      'passingTests',
      'regionId',
      'schemaVersion',
      'textHash',
      'verifiedAt',
    ]);
    // A record with source text in it does not validate.
    await expect(
      writeRegionMutants(work, {
        ...entry(),
        mutants: [{ id: 'if (a <= b)', status: 'killed', failingTests: [] }],
      }),
    ).rejects.toThrow();
  });

  it('ignores unreadable entries and refuses names that are not region IDs', async () => {
    writeFileSync(join(work, MUTANTS_CACHE_DIR, `${'c'.repeat(40)}.json`), '{ nope');
    expect(await readRegionMutants(work, 'c'.repeat(40), 'h1')).toBeUndefined();
    await expect(writeRegionMutants(work, entry({ regionId: '../escape' }))).rejects.toThrow(
      /region ID/,
    );
  });

  it('hashes the exact region text, so whitespace changes make entries stale', () => {
    const a = 'x\nfunction f() {\n  return 1;\n}\n';
    const b = 'x\nfunction f() {\n    return 1;\n}\n';
    expect(regionTextHash(a, { startLine: 2, endLine: 4 })).not.toBe(
      regionTextHash(b, { startLine: 2, endLine: 4 }),
    );
    expect(regionTextHash(a, { startLine: 2, endLine: 4 })).toBe(
      regionTextHash(`y${a}`, { startLine: 2, endLine: 4 }),
    );
  });

  it('retries failed baselines after a day and uncaught regions after a week', () => {
    const now = (days: number) => new Date(Date.parse('2026-12-01T00:00:00Z') + days * 86_400_000);
    expect(isFresh(entry(), now(365))).toBe(true);
    expect(isFresh(entry({ baseline: 'failed', mutants: [] }), now(0.5))).toBe(true);
    expect(isFresh(entry({ baseline: 'failed', mutants: [] }), now(2))).toBe(false);
    expect(isFresh(entry({ baseline: 'no-tests', mutants: [] }), now(2))).toBe(false);
    const uncaught = entry({
      mutants: [{ id: 'boundary:1:2:0', status: 'survived', failingTests: [] }],
    });
    expect(isFresh(uncaught, now(3))).toBe(true);
    expect(isFresh(uncaught, now(8))).toBe(false);
  });
});

describe('helpers', () => {
  const m = (id: string, difficulty: Mutation['difficulty']) => ({ id, difficulty }) as Mutation;

  it('tries every difficulty early', () => {
    const order = tryOrder([m('h1', 'hard'), m('h2', 'hard'), m('e1', 'easy'), m('m1', 'medium')]);
    expect(order.map((x) => x.id)).toEqual(['e1', 'm1', 'h1', 'h2']);
  });

  it('writes zero values and n + 1 the way a person would', () => {
    expect(goZero('int')).toBe('0');
    expect(goZero('string')).toBe('""');
    expect(goZero('*User')).toBe('nil');
    expect(goZero('[]int')).toBe('nil');
    expect(goZero('Point')).toBe('*new(Point)');
    expect(rustZero('i64')).toBe('0');
    expect(rustZero('f64')).toBe('0.0');
    expect(rustZero('Option<u8>')).toBe('None');
    expect(rustZero('Result<i32, E>')).toBe('Default::default()');
    expect(plusOne('i')).toBe('i + 1');
    expect(plusOne('xs.len()')).toBe('xs.len() + 1');
    expect(plusOne('a ? b : c')).toBe('(a ? b : c) + 1');
  });

  it('keeps mutated builds and caches inside the worktree, and runs offline', () => {
    const env = testEnv({ CARGO_TARGET_DIR: '/home/me/target', GOFLAGS: '-v' }, '/tmp/naur-wt-1');
    expect(env.CARGO_TARGET_DIR).toBe(join('/tmp/naur-wt-1', 'target'));
    expect(env.GOFLAGS).toBe('-v -count=1');
    expect(env.GOPROXY).toBe('off');
    expect(env.PYTHONDONTWRITEBYTECODE).toBe('1');
    expect(env.MSBUILDDISABLENODEREUSE).toBe('1');
  });
});
