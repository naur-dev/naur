// Understanding coverage, the human baseline, breakdowns and hotspots (spec section 9).
//
//   Coverage = Σ w·share·R / Σ w·share   over regions whose state is "agent" or "mixed"
//   Baseline = Σ w·(1−share)·R / Σ w·(1−share)   over "human" regions
//
// share is the region's agent share, R the user's retrievability for it (0 without a card).
// A value is null when its denominator is 0 (nothing to measure), never a misleading 0.
// Pure functions.

export interface CoverageRegion {
  id: string;
  file: string;
  name: string;
  qualifiedName: string;
  state: 'agent' | 'human' | 'mixed';
  agentShare: number;
  /** Risk weight w. */
  weight: number;
  /** R at the time of measurement, 0..1. */
  retrievability: number;
  /** Non-blank lines. */
  loc: number;
  /** Agent-written non-blank lines, and how many of those have high confidence. */
  agentLines: number;
  highConfidenceAgentLines: number;
}

export interface CoverageSummary {
  /** Understanding coverage, 0..1, or null when no region is agent-written. */
  coverage: number | null;
  /** Human baseline, 0..1, or null when no region is human-written. */
  baseline: number | null;
  /** Agent-written share of all non-blank lines in regions, 0..1 (0 for no regions). */
  agentShare: number;
  /** Share of agent-written lines whose attribution confidence is high, 0..1. */
  highConfidenceShare: number;
  counts: { agent: number; mixed: number; human: number };
}

const isAgentWritten = (r: Pick<CoverageRegion, 'state'>) => r.state !== 'human';

function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

/** Coverage of a set of regions (agent and mixed regions only). */
export function coverageOf(regions: readonly CoverageRegion[]): number | null {
  let numerator = 0;
  let denominator = 0;
  for (const r of regions) {
    if (!isAgentWritten(r)) continue;
    numerator += r.weight * r.agentShare * r.retrievability;
    denominator += r.weight * r.agentShare;
  }
  return ratio(numerator, denominator);
}

/** The human baseline: the same formula over human regions, weighted by their human share. */
export function baselineOf(regions: readonly CoverageRegion[]): number | null {
  let numerator = 0;
  let denominator = 0;
  for (const r of regions) {
    if (isAgentWritten(r)) continue;
    const human = 1 - r.agentShare;
    numerator += r.weight * human * r.retrievability;
    denominator += r.weight * human;
  }
  return ratio(numerator, denominator);
}

export function coverageSummary(regions: readonly CoverageRegion[]): CoverageSummary {
  const loc = regions.reduce((sum, r) => sum + r.loc, 0);
  const agentLines = regions.reduce((sum, r) => sum + r.agentLines, 0);
  const high = regions.reduce((sum, r) => sum + r.highConfidenceAgentLines, 0);
  const counts = { agent: 0, mixed: 0, human: 0 };
  for (const r of regions) counts[r.state]++;
  return {
    coverage: coverageOf(regions),
    baseline: baselineOf(regions),
    agentShare: loc > 0 ? agentLines / loc : 0,
    highConfidenceShare: agentLines > 0 ? high / agentLines : 0,
    counts,
  };
}

export type Hotspot<R extends CoverageRegion = CoverageRegion> = R & {
  /** w × share × (1 − R): how much understanding is missing, weighted by risk. */
  debt: number;
};

/** Code-unit order, the same on every machine (localeCompare depends on the locale). */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Debt hotspots (section 9.3): agent-written regions ranked by w × share × (1 − R), largest
 * first. Ties keep a stable order (file, then name). Regions with no debt are left out.
 */
export function hotspots<R extends CoverageRegion>(
  regions: readonly R[],
  limit: number,
): Hotspot<R>[] {
  return regions
    .filter(isAgentWritten)
    .map((r) => ({ ...r, debt: r.weight * r.agentShare * (1 - r.retrievability) }))
    .filter((h) => h.debt > 0)
    .sort(
      (a, b) =>
        b.debt - a.debt ||
        compareText(a.file, b.file) ||
        compareText(a.qualifiedName, b.qualifiedName) ||
        compareText(a.id, b.id),
    )
    .slice(0, limit);
}

/** The folder of a repo-relative POSIX path ("." for the root). */
export function directoryOf(file: string): string {
  const slash = file.lastIndexOf('/');
  return slash === -1 ? '.' : file.slice(0, slash);
}

/** Coverage and baseline per file or per directory (section 9.3), keys sorted. */
export function breakdown(
  regions: readonly CoverageRegion[],
  by: 'file' | 'directory',
): Map<string, { coverage: number | null; baseline: number | null; regions: number }> {
  const groups = new Map<string, CoverageRegion[]>();
  for (const r of regions) {
    const key = by === 'file' ? r.file : directoryOf(r.file);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return new Map(
    [...groups.keys()].sort().map((key) => {
      const group = groups.get(key) as CoverageRegion[];
      return [
        key,
        { coverage: coverageOf(group), baseline: baselineOf(group), regions: group.length },
      ];
    }),
  );
}
