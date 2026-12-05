// Team coverage (spec sections 9.4 and 15.6), opt-in. Each member who runs `naur team share`
// commits .naur/team/<member-id>.json: per-region retrievability rounded to 0.1, for the
// agent-written regions only. No names, answers or times. The ID is random per member and
// repository (the CLI keeps it in the personal data folder), so unlike a hash of the email it
// cannot be worked back from git log.
//
// Team coverage: the risk-weighted share of agent-written regions where at least one member
// has R ≥ 0.7. Two-person coverage: the same with at least two (a bus-factor measure). With
// fewer than 3 members only the repository total is shown, so no one can be singled out. naur
// never shows a per-person view.
import { z } from 'zod';
import { type CoverageRegion, directoryOf } from './coverage.ts';

export const TEAM_FILE_SCHEMA_VERSION = 1;
/** R at or above this counts as "understood" for team coverage. */
export const TEAM_UNDERSTOOD = 0.7;
/** Fewer members than this: only the repository total is shown. */
export const TEAM_MIN_MEMBERS = 3;

export const TeamFileSchema = z.strictObject({
  schemaVersion: z.literal(TEAM_FILE_SCHEMA_VERSION),
  /** The member's random ID (also the file name). */
  member: z.string().regex(/^[0-9a-f]{16}$/),
  /** Region ID → R rounded to 0.1. */
  regions: z.record(
    z.string().min(1),
    z
      .number()
      .min(0)
      .max(1)
      .refine((r) => Math.abs(r * 10 - Math.round(r * 10)) < 1e-9, 'rounded to 0.1'),
  ),
});
export type TeamFile = z.infer<typeof TeamFileSchema>;

/** R rounded to 0.1 (and kept in 0..1). */
export const roundTenth = (r: number) => Math.min(1, Math.max(0, Math.round(r * 10) / 10));

/** The member's file: their R for every agent-written region, rounded, keys sorted. */
export function teamFileFor(member: string, regions: readonly CoverageRegion[]): TeamFile {
  const entries = regions
    .filter((r) => r.state !== 'human')
    .map((r) => [r.id, roundTenth(r.retrievability)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    schemaVersion: TEAM_FILE_SCHEMA_VERSION,
    member,
    regions: Object.fromEntries(entries),
  };
}

export interface TeamNumbers {
  /** Share understood by at least one member, or null when nothing is agent-written. */
  team: number | null;
  /** Share understood by at least two members. */
  twoPerson: number | null;
  /** Agent-written regions counted. */
  regions: number;
}

export interface TeamView {
  members: number;
  /** False when fewer than TEAM_MIN_MEMBERS have shared: only `total` is filled in. */
  byDirectoryShown: boolean;
  total: TeamNumbers;
  directories: (TeamNumbers & { path: string })[];
}

function numbers(regions: readonly CoverageRegion[], files: readonly TeamFile[]): TeamNumbers {
  let weight = 0;
  let one = 0;
  let two = 0;
  let count = 0;
  for (const r of regions) {
    if (r.state === 'human') continue;
    const w = r.weight * r.agentShare;
    const understood = files.filter((f) => (f.regions[r.id] ?? 0) >= TEAM_UNDERSTOOD).length;
    count++;
    weight += w;
    if (understood >= 1) one += w;
    if (understood >= 2) two += w;
  }
  return {
    team: weight > 0 ? one / weight : null,
    twoPerson: weight > 0 ? two / weight : null,
    regions: count,
  };
}

/**
 * Team and two-person coverage over the current regions (their weights and agent shares come
 * from this measurement; R comes from the members' files). Regions a file does not mention
 * count as R = 0 for that member. One file per member: later duplicates are ignored.
 */
export function teamView(regions: readonly CoverageRegion[], files: readonly TeamFile[]): TeamView {
  const seen = new Set<string>();
  const unique = files.filter((f) => !seen.has(f.member) && seen.add(f.member));
  const shown = unique.length >= TEAM_MIN_MEMBERS;
  const byDir = new Map<string, CoverageRegion[]>();
  if (shown) {
    for (const r of regions) {
      if (r.state === 'human') continue;
      const dir = directoryOf(r.file);
      byDir.set(dir, [...(byDir.get(dir) ?? []), r]);
    }
  }
  return {
    members: unique.length,
    byDirectoryShown: shown,
    total: numbers(regions, unique),
    directories: [...byDir.keys()]
      .sort()
      .map((path) => ({ path, ...numbers(byDir.get(path) as CoverageRegion[], unique) })),
  };
}
