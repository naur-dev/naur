// Phase 6 acceptance: formula unit tests with hand-calculated expected values, including the
// two worked examples in spec section 8. Each expected value is worked out in the comment next
// to it, not by calling the code under test.
import { describe, expect, it } from 'vitest';
import { breakdown, type CoverageRegion, coverageSummary, hotspots } from './coverage.ts';
import { DESIRED_RETENTION_AT_STABILITY, retrievability } from './retrievability.ts';
import { churnNorms, fanInNorms, riskWeight } from './risk.ts';

describe('risk weight (spec section 8)', () => {
  it('matches the first worked example: 40 lines, churn 0.5, fan-in 0.8, no tests', () => {
    // log2(41) = 5.357552; × 1.5 × 1.4 × 1.5 = 5.357552 × 3.15 = 16.876289
    expect(riskWeight({ loc: 40, churn90d: 0.5, fanIn: 0.8, testGap: 1 })).toBeCloseTo(
      16.876289,
      5,
    );
    expect(riskWeight({ loc: 40, churn90d: 0.5, fanIn: 0.8, testGap: 1 }).toFixed(1)).toBe('16.9');
  });

  it('matches the second worked example: a 5-line helper, no churn, direct tests', () => {
    // log2(6) = 2.584963; one caller in a repo whose busiest function has many: fan-in ≈ 0.
    expect(riskWeight({ loc: 5, churn90d: 0, fanIn: 0, testGap: 0 })).toBeCloseTo(2.584963, 5);
    expect(riskWeight({ loc: 5, churn90d: 0, fanIn: 0, testGap: 0 }).toFixed(1)).toBe('2.6');
  });

  it('uses the configured weights', () => {
    // log2(8) = 3; (1 + 2×1) × (1 + 0×1) × (1 + 1×0.5) = 3 × 3 × 1 × 1.5 = 13.5
    expect(
      riskWeight(
        { loc: 7, churn90d: 1, fanIn: 1, testGap: 0.5 },
        { churn: 2, fanIn: 0, testGap: 1 },
      ),
    ).toBe(13.5);
  });

  it('normalises churn by the 95th percentile, capped at 1', () => {
    // 20 regions with churn 0..19: nearest-rank p95 is the value at rank ceil(0.95 × 20) = 19,
    // the 19th smallest, which is 18. So 18 and 19 → 1 (capped), 10 → 10/18.
    const counts = Array.from({ length: 20 }, (_, i) => i);
    const norms = churnNorms(counts);
    expect(norms[0]).toBe(0);
    expect(norms[18]).toBe(1);
    expect(norms[19]).toBe(1);
    expect(norms[10]).toBeCloseTo(10 / 18, 10);
    // One busy region among quiet ones: p95 of [0,0,0,0,10] is 10, so 10 → 1, 5 → 0.5.
    expect(churnNorms([0, 0, 0, 5, 10])).toEqual([0, 0, 0, 0.5, 1]);
    // No churn at all: everything 0, never NaN.
    expect(churnNorms([0, 0, 0])).toEqual([0, 0, 0]);
    // 1 changed region of 21 (under 5%): p95 = value at rank ceil(0.95 × 21) = 20, which is 0.
    // The changed region is above the 95th percentile, so it gets the cap, 1.
    const quiet = [...Array.from({ length: 20 }, () => 0), 3];
    expect(churnNorms(quiet).at(-1)).toBe(1);
    expect(churnNorms(quiet).slice(0, 20)).toEqual(Array.from({ length: 20 }, () => 0));
  });

  it('normalises fan-in as log2(1 + n) over the repo maximum', () => {
    // max n = 7: log2(8) = 3. n = 1: log2(2)/3 = 1/3. n = 3: log2(4)/3 = 2/3.
    const norms = fanInNorms([0, 1, 3, 7]);
    expect(norms[0]).toBe(0);
    expect(norms[1]).toBeCloseTo(1 / 3, 10);
    expect(norms[2]).toBeCloseTo(2 / 3, 10);
    expect(norms[3]).toBe(1);
    expect(fanInNorms([0, 0])).toEqual([0, 0]);
  });
});

describe('retrievability (FSRS forgetting curve)', () => {
  it('is 1 at once, 0.9 after one stability interval, and falls with time', () => {
    // FSRS-6 with ts-fsrs's default decay d = w[20] = 0.1542:
    // R(t, S) = (1 + f × t/S)^-d with f = 0.9^(-1/d) − 1 = 0.980346…, so R(S, S) = 0.9 exactly.
    expect(retrievability(0, 30)).toBe(1);
    expect(retrievability(30, 30)).toBeCloseTo(0.9, 12);
    expect(DESIRED_RETENTION_AT_STABILITY).toBe(0.9);
    // When f × t/S = 1 (t = 10.200475 days, S = 10): R = 2^-0.1542 = 0.8986305.
    expect(retrievability(10 / 0.9803464944134797, 10)).toBeCloseTo(0.8986305, 7);
    // A year after one 30-day interval: (1 + 0.980346 × 365/30)^-0.1542 = 0.6739.
    expect(retrievability(365, 30)).toBeCloseTo(0.6739, 4);
    expect(retrievability(100, 30)).toBeLessThan(retrievability(50, 30));
  });

  it('treats a missing card, no stability or a future review as the edges', () => {
    expect(retrievability(10, 0)).toBe(0);
    expect(retrievability(-5, 30)).toBe(1);
  });
});

describe('coverage (spec section 9)', () => {
  const region = (
    id: string,
    file: string,
    state: CoverageRegion['state'],
    share: number,
    weight: number,
    r: number,
  ): CoverageRegion => ({
    id,
    file,
    name: id,
    qualifiedName: id,
    state,
    agentShare: share,
    weight,
    retrievability: r,
    loc: 10,
    agentLines: Math.round(share * 10),
    highConfidenceAgentLines: Math.round(share * 10),
  });

  // Hand-made repository:
  //   a  agent 1.0  w=10 R=0.5    → w·share = 10,  w·share·R = 5
  //   b  mixed 0.5  w=4  R=0      → w·share = 2,   w·share·R = 0
  //   c  agent 1.0  w=6  R=1      → w·share = 6,   w·share·R = 6
  //   h  human 0.0  w=8  R=0.75   → baseline only
  //   k  human 0.0  w=2  R=0      → baseline only
  const regions = [
    region('a', 'src/x/a.ts', 'agent', 1, 10, 0.5),
    region('b', 'src/x/b.ts', 'mixed', 0.5, 4, 0),
    region('c', 'src/y/c.ts', 'agent', 1, 6, 1),
    region('h', 'src/y/h.ts', 'human', 0, 8, 0.75),
    region('k', 'lib/k.ts', 'human', 0, 2, 0),
  ];

  it('weights retrievability by risk and agent share', () => {
    // coverage = (5 + 0 + 6) / (10 + 2 + 6) = 11/18 = 0.611111
    // baseline = (8×1×0.75 + 2×1×0) / (8 + 2) = 6/10 = 0.6
    // agent share of code = agent lines / all lines, by risk weight × loc is not used: plain
    //   lines: agentLines a=10, b=5, c=10, h=0, k=0 over loc (10 each) → 25/50 = 0.5
    const summary = coverageSummary(regions);
    expect(summary.coverage).toBeCloseTo(11 / 18, 12);
    expect(summary.baseline).toBeCloseTo(0.6, 12);
    expect(summary.agentShare).toBe(0.5);
    expect(summary.counts).toEqual({ agent: 2, mixed: 1, human: 2 });
    // all agent lines are high confidence here
    expect(summary.highConfidenceShare).toBe(1);
  });

  it('is null (not 0) when there is nothing to measure', () => {
    const humanOnly = coverageSummary([region('h', 'h.ts', 'human', 0, 8, 0.5)]);
    expect(humanOnly.coverage).toBeNull();
    expect(humanOnly.baseline).toBe(0.5);
    expect(coverageSummary([]).baseline).toBeNull();
  });

  it('ranks hotspots by w × share × (1 − R)', () => {
    // a: 10×1×0.5 = 5; b: 4×0.5×1 = 2; c: 6×1×0 = 0 → a, b (c has nothing left to learn)
    expect(hotspots(regions, 5).map((h) => [h.id, h.debt])).toEqual([
      ['a', 5],
      ['b', 2],
    ]);
  });

  it('breaks coverage down by file and directory', () => {
    // src/x: (5 + 0) / (10 + 2) = 5/12; src/y: 6/6 = 1; lib: nothing agent-written → null
    const dirs = breakdown(regions, 'directory');
    expect(dirs.get('src/x')?.coverage).toBeCloseTo(5 / 12, 12);
    expect(dirs.get('src/y')?.coverage).toBe(1);
    expect(dirs.get('lib')?.coverage).toBeNull();
    expect(breakdown(regions, 'file').get('src/x/b.ts')?.coverage).toBe(0);
  });
});
