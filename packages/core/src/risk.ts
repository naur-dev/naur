// The risk weight of a region (spec section 8):
//   w = log2(1 + loc) × (1 + a·churn90d_norm) × (1 + b·fanIn_norm) × (1 + c·testGap)
// with a = 1.0, b = 0.5, c = 0.5 by default (config [risk]). Pure functions.
import type { RiskFactors } from './types.ts';

export interface RiskWeights {
  /** a: weight of churn (config risk.churn_weight). */
  churn: number;
  /** b: weight of fan-in (config risk.fan_in_weight). */
  fanIn: number;
  /** c: weight of the test gap (config risk.test_gap_weight). */
  testGap: number;
}

export const DEFAULT_RISK_WEIGHTS: RiskWeights = { churn: 1.0, fanIn: 0.5, testGap: 0.5 };

/**
 * The risk weight. `churn90d` and `fanIn` must already be normalised to 0..1 (churnNorms,
 * fanInNorms); `testGap` is 0, 0.5 or 1.
 */
export function riskWeight(
  factors: RiskFactors,
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
): number {
  return (
    Math.log2(1 + factors.loc) *
    (1 + weights.churn * factors.churn90d) *
    (1 + weights.fanIn * factors.fanIn) *
    (1 + weights.testGap * factors.testGap)
  );
}

/** The nearest-rank percentile (0 < p ≤ 1) of a list of numbers; 0 for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1] as number;
}

/**
 * Churn normalised per region: commits touching it in the last 90 days, divided by the
 * repository's 95th percentile, capped at 1. All 0 when nothing changed.
 *
 * When fewer than 5% of regions changed, the 95th percentile is 0. Any change is then above
 * it, so every changed region gets the cap, 1 (the limit of c / p95 as p95 → 0).
 */
export function churnNorms(counts: readonly number[]): number[] {
  const p95 = percentile(counts, 0.95);
  return counts.map((c) => (p95 > 0 ? Math.min(1, c / p95) : c > 0 ? 1 : 0));
}

/** Fan-in normalised per region: log2(1 + callers) divided by the repository maximum. */
export function fanInNorms(callers: readonly number[]): number[] {
  const max = Math.max(0, ...callers.map((c) => Math.log2(1 + c)));
  return callers.map((c) => (max > 0 ? Math.log2(1 + c) / max : 0));
}
