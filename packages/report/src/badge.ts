// The README badge (spec section 15.4): a shields.io endpoint JSON written to .naur/badge.json.
// shields.io reads schemaVersion, label, message and color.
// https://shields.io/badges/endpoint-badge

export type BadgeMetric = 'self' | 'team' | 'agent-share';

export interface BadgeJson {
  schemaVersion: 1;
  label: string;
  message: string;
  color: string;
}

/** Colour bands for understanding coverage: < 40 red, 40–59 orange, 60–79 yellowgreen, ≥ 80. */
export function coverageColor(coverage: number): string {
  const pct = Math.round(coverage * 100);
  if (pct < 40) return 'red';
  if (pct < 60) return 'orange';
  if (pct < 80) return 'yellowgreen';
  return 'brightgreen';
}

/** A fraction as a whole percentage: 0.615 → "62%". */
export function percentText(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/**
 * The badge for a metric. `value` is the coverage (self or team) or the agent share, from 0 to
 * 1, or null when there is nothing to measure. Agent share is a fact, not a grade, so its
 * colour never changes.
 */
export function badgeFor(metric: BadgeMetric, value: number | null): BadgeJson {
  const label =
    metric === 'agent-share'
      ? 'agent-written'
      : metric === 'team'
        ? 'team understanding'
        : 'understanding';
  if (value === null) return { schemaVersion: 1, label, message: 'n/a', color: 'lightgrey' };
  return {
    schemaVersion: 1,
    label,
    message: percentText(value),
    color: metric === 'agent-share' ? 'blue' : coverageColor(value),
  };
}

/** The README line for a badge committed to a GitHub repository. */
export function badgeMarkdown(owner: string, repo: string, label: string, branch = 'main'): string {
  const raw = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/.naur/badge.json`;
  return `![${label}](https://img.shields.io/endpoint?url=${encodeURIComponent(raw)})`;
}
