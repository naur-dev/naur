import type { RegionExtractor } from '@naur/core';
import { createTypeScriptExtractor, typescriptPlugin } from '@naur/lang-ts';
import { beforeAll, describe, expect, it } from 'vitest';
import { type RegionMutants, regionTextHash } from './cache.ts';
import { findMutations } from './mutate/engine.ts';
import {
  FOLLOW_UP_QUESTION,
  followUp,
  generateSpotBug,
  isCorrectLine,
  SPOT_BUG_QUESTION,
  targetDifficulty,
} from './spot-bug.ts';

const SOURCE = `// calc
export function clamp(value: number, low: number, high: number): number {
  if (value < low) {
    return low;
  }
  if (value > high) {
    return high;
  }
  return value;
}
`;

let extractor: RegionExtractor;
beforeAll(async () => {
  extractor = await createTypeScriptExtractor();
});

/** A fixed sequence, so picks are repeatable. */
const sequence = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length] as number;
};

describe('spot the bug', () => {
  const setup = () => {
    const region = extractor.extract('src/calc.ts', SOURCE)[0];
    if (!region) throw new Error('no region');
    const plugin = typescriptPlugin();
    const mutations = findMutations({
      extractor,
      plugin,
      file: 'src/calc.ts',
      source: SOURCE,
      region,
    });
    return { region, plugin, mutations };
  };

  it('shows a verified mutant with no diff and keeps the answer key apart', () => {
    const { region, plugin, mutations } = setup();
    const boundary = mutations.find((m) => m.operator === 'boundary' && m.original === '<');
    const literal = mutations.find((m) => m.operator === 'condition-forcing');
    if (!boundary || !literal) throw new Error('expected mutants');
    const verified: RegionMutants = {
      schemaVersion: 1,
      regionId: region.id,
      file: 'src/calc.ts',
      textHash: regionTextHash(SOURCE, region),
      baseline: 'passed',
      passingTests: ['calc > a', 'calc > b', 'calc > c', 'calc > d', 'other > e'],
      mutants: [
        { id: boundary.id, status: 'killed', failingTests: ['calc > d'] },
        { id: literal.id, status: 'survived', failingTests: [] },
      ],
      verifiedAt: '2026-12-01T00:00:00Z',
    };
    const result = generateSpotBug({
      extractor,
      plugin,
      file: 'src/calc.ts',
      source: SOURCE,
      region,
      verified,
      untested: false,
      allowUnverified: true,
      stability: 30,
      random: sequence(0.1, 0.7, 0.3, 0.9),
    });
    if (!result) throw new Error('no drill');
    const { drill, answer } = result;
    expect(drill.type).toBe('spot-bug');
    expect(drill.verified).toBe(true);
    expect(drill.prompt.question).toBe(SPOT_BUG_QUESTION);
    expect(drill.prompt.firstLine).toBe(2);
    expect(drill.prompt.lines[1]).toBe('  if (value <= low) {');
    // The prompt holds no hint of where the change is.
    expect(JSON.stringify(drill)).not.toMatch(/boundary|changed|original/);
    expect(answer.changed).toEqual([3, 3]);
    expect(answer.originalLines).toEqual(['  if (value < low) {']);
    expect(answer.mutatedLines).toEqual(['  if (value <= low) {']);
    expect(answer.caughtBy).toEqual(['calc > d']);
    expect(isCorrectLine(answer, 3)).toBe(true);
    expect(isCorrectLine(answer, 4)).toBe(false);
    // Follow-up: the real failing test and three passing tests of the same suite.
    expect(answer.followUp?.question).toBe(FOLLOW_UP_QUESTION);
    expect(answer.followUp?.choices).toHaveLength(4);
    expect(answer.followUp?.choices[answer.followUp.correct]).toBe('calc > d');
    expect(answer.followUp?.choices).not.toContain('other > e');
  });

  it('offers unverified drills only for untested regions, and says so', () => {
    const { region, plugin } = setup();
    const base = {
      extractor,
      plugin,
      file: 'src/calc.ts',
      source: SOURCE,
      region,
      verified: undefined,
      stability: undefined,
    };
    expect(generateSpotBug({ ...base, untested: false, allowUnverified: true })).toBeUndefined();
    expect(generateSpotBug({ ...base, untested: true, allowUnverified: false })).toBeUndefined();
    const unverified = generateSpotBug({
      ...base,
      untested: true,
      allowUnverified: true,
      random: () => 0,
    });
    expect(unverified?.drill.verified).toBe(false);
    expect(unverified?.drill.prompt.note).toMatch(/not verified/);
    expect(unverified?.answer.followUp).toBeUndefined();
    // A new card gets an easy operator.
    expect(
      unverified ? ['negation-removal', 'literal-change', 'return-value', 'condition-forcing'] : [],
    ).toContain(unverified?.answer.operator);
  });

  it('ignores cached mutants verified against other code', () => {
    const { region, plugin, mutations } = setup();
    const stale: RegionMutants = {
      schemaVersion: 1,
      regionId: region.id,
      file: 'src/calc.ts',
      textHash: 'another version',
      baseline: 'passed',
      passingTests: [],
      mutants: [{ id: mutations[0]?.id ?? '', status: 'killed', failingTests: ['t'] }],
      verifiedAt: '2026-12-01T00:00:00Z',
    };
    expect(
      generateSpotBug({
        extractor,
        plugin,
        file: 'src/calc.ts',
        source: SOURCE,
        region,
        verified: stale,
        untested: false,
        allowUnverified: true,
        stability: 1,
      }),
    ).toBeUndefined();
  });

  it('accepts the lines on either side of a removed line', () => {
    const source = 'export function run(): void {\n  setUp();\n  save();\n  done();\n}\n';
    const region = extractor.extract('src/run.ts', source)[0];
    if (!region) throw new Error('no region');
    const plugin = typescriptPlugin();
    const removal = findMutations({ extractor, plugin, file: 'src/run.ts', source, region }).find(
      (m) => m.operator === 'call-removal' && m.original.includes('save'),
    );
    if (!removal) throw new Error('no removal');
    const verified: RegionMutants = {
      schemaVersion: 1,
      regionId: region.id,
      file: 'src/run.ts',
      textHash: regionTextHash(source, region),
      baseline: 'passed',
      passingTests: [],
      mutants: [{ id: removal.id, status: 'killed', failingTests: ['t > saves'] }],
      verifiedAt: '2026-12-01T00:00:00Z',
    };
    const result = generateSpotBug({
      extractor,
      plugin,
      file: 'src/run.ts',
      source,
      region,
      verified,
      untested: false,
      allowUnverified: false,
      stability: 10,
    });
    // The line is gone without a trace; lines 2 (setUp) and 3 (now done) border the gap.
    expect(result?.drill.prompt.lines).toEqual([
      'export function run(): void {',
      '  setUp();',
      '  done();',
      '}',
    ]);
    expect(result?.answer.changed).toEqual([2, 3]);
    expect(result?.answer.mutatedLines).toEqual([]);
    expect(result?.answer.originalLines).toEqual(['  save();']);
  });

  it('gives each drill a random ID that does not lead back to the bug', () => {
    const { region, plugin } = setup();
    const base = {
      extractor,
      plugin,
      file: 'src/calc.ts',
      source: SOURCE,
      region,
      verified: undefined,
      untested: true,
      allowUnverified: true,
      stability: undefined,
      random: () => 0,
    };
    const a = generateSpotBug(base);
    const b = generateSpotBug(base);
    expect(a?.answer.operator).toBe(b?.answer.operator);
    expect(a?.drill.id).not.toBe(b?.drill.id);
    expect(a?.drill.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('chooses difficulty by stability and needs three decoys for the follow-up', () => {
    expect(targetDifficulty(undefined)).toBe('easy');
    expect(targetDifficulty(10)).toBe('medium');
    expect(targetDifficulty(60)).toBe('hard');
    expect(followUp(['s > x'], ['s > a', 's > b'], () => 0)).toBeUndefined();
    expect(followUp([], ['s > a', 's > b', 's > c'], () => 0)).toBeUndefined();
  });
});
