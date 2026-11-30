// Matching current lines against agent write events (spec section 6.3, steps 5 and 7).
import type { AgentId } from '@naur/core';
import { cursorLineHash } from './cursor-hash.ts';
import { lineFingerprints, normaliseLine, singleLineFingerprint } from './fingerprint.ts';

/** One write event, reduced to what matching needs (no code is kept). */
export interface SessionEvent {
  agent: AgentId;
  /** When the agent wrote it, in Unix milliseconds. */
  time: number;
  /** Fingerprints of the lines the event added. */
  fingerprints: ReadonlySet<string>;
  /** True for events from line-hash tools (Cursor): current lines are hashed the same way. */
  hashedLines?: boolean;
  /** For line-hash events: the paths the tool may have hashed with (its spelling, and suffixes). */
  hashPaths?: string[];
}

/** Where a current line came from in git: its blame commit and commit time. */
export interface LineOrigin {
  commit: string;
  /** Committer time in Unix seconds; 0 for a line that is not committed yet. */
  time: number;
}

export interface MatchOptions {
  /** How much later than the line's commit an event may be (config match_tolerance_minutes). */
  toleranceMinutes?: number;
  /**
   * The repo-relative file. Line-hash events carry the path the tool hashed with; this is the
   * fallback for events that do not.
   */
  file?: string;
}

/** How far (in lines) a short line looks for a matched neighbour from the same commit. */
const FILL_WINDOW = 3;

/**
 * The agent of each line an agent event explains, by 0-based index.
 * - A line matches an event if one of its fingerprints is among the event's, and the event is
 *   no later than the line's commit time plus the tolerance. Uncommitted lines match any event.
 *   With several events, the earliest wins.
 * - A line a person changed afterwards has other fingerprints, so it does not match (step 7).
 * - Short lines (such as "}") have no fingerprint. One takes the agent of the nearest matched
 *   line within a few lines that came from the same commit (the agent wrote the whole block).
 */
/** A path and its shorter suffixes ("pkg/src/a.ts", "src/a.ts", "a.ts"). */
export function pathSuffixes(path: string): string[] {
  const parts = path.split('/');
  return parts.map((_, i) => parts.slice(i).join('/'));
}

/**
 * Line-hash events (Cursor) record one hash per line, without neighbours. To keep the spec's
 * caution about generic lines (section 6.3, steps 2 and 3):
 * - short lines (fewer than 4 non-space characters) are not matched by hash; they go through the
 *   same-commit fill below like any other short line;
 * - a line whose text appears more than once in the file matches only if its nearest longer
 *   neighbour (above or below) matches too, so a person's copy of a common agent line elsewhere
 *   in the file is not taken for the agent's.
 * The hash covers the path as Cursor spelled it, relative to Cursor's own root: each event
 * carries its path's suffixes (`hashPaths`), so a session started in a subfolder still matches.
 */
function matchHashedLines(
  lines: readonly string[],
  sorted: readonly SessionEvent[],
  latestFor: (index: number) => number,
  file: string | undefined,
  matched: Map<number, AgentId>,
): void {
  const hashedEvents = sorted.filter((e) => e.hashedLines);
  if (hashedEvents.length === 0) return;
  const paths = [
    ...new Set(hashedEvents.flatMap((e) => e.hashPaths ?? (file ? pathSuffixes(file) : []))),
  ];
  const candidates = new Map<number, SessionEvent>();
  const counts = new Map<string, number>();
  for (const line of lines) {
    const key = normaliseLine(line);
    if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  lines.forEach((text, index) => {
    if (matched.has(index) || normaliseLine(text) === undefined) return;
    const own = paths.map((path) => `cursor-murmur3:${cursorLineHash(path, text)}`);
    const event = hashedEvents.find(
      (e) => e.time <= latestFor(index) && own.some((p) => e.fingerprints.has(p)),
    );
    if (event) candidates.set(index, event);
  });
  const nearestLonger = (index: number, step: -1 | 1) => {
    for (let i = index + step; i >= 0 && i < lines.length; i += step) {
      if (normaliseLine(lines[i] ?? '') !== undefined) return i;
    }
    return undefined;
  };
  for (const [index, event] of candidates) {
    const unique = (counts.get(normaliseLine(lines[index] ?? '') ?? '') ?? 0) <= 1;
    const above = nearestLonger(index, -1);
    const below = nearestLonger(index, 1);
    const neighbourMatches =
      (above !== undefined && candidates.has(above)) ||
      (below !== undefined && candidates.has(below));
    if (unique || neighbourMatches) matched.set(index, event.agent);
  }
}

export function matchLines(
  lines: readonly string[],
  origins: readonly LineOrigin[],
  events: readonly SessionEvent[],
  options: MatchOptions = {},
): Map<number, AgentId> {
  const tolerance = (options.toleranceMinutes ?? 10) * 60_000;
  const sorted = [...events].sort((a, b) => a.time - b.time);
  const prints = lineFingerprints(lines, true);
  const matched = new Map<number, AgentId>();

  const latestFor = (index: number) => {
    const origin = origins[index];
    return !origin || origin.time === 0 ? Number.POSITIVE_INFINITY : origin.time * 1000 + tolerance;
  };
  lines.forEach((_text, index) => {
    const neighbourPrints = prints[index];
    if (!neighbourPrints) return;
    const own = [
      ...neighbourPrints,
      singleLineFingerprint(normaliseLine(lines[index] ?? '') ?? ''),
    ];
    const event = sorted.find(
      (e) => e.time <= latestFor(index) && own.some((p) => e.fingerprints.has(p)),
    );
    if (event) matched.set(index, event.agent);
  });
  matchHashedLines(lines, sorted, latestFor, options.file, matched);

  lines.forEach((text, index) => {
    if (matched.has(index) || text.trim() === '' || normaliseLine(text) !== undefined) return;
    const commit = origins[index]?.commit;
    for (let distance = 1; distance <= FILL_WINDOW; distance++) {
      for (const neighbour of [index - distance, index + distance]) {
        const agent = matched.get(neighbour);
        if (
          agent &&
          normaliseLine(lines[neighbour] ?? '') !== undefined &&
          origins[neighbour]?.commit === commit
        ) {
          matched.set(index, agent);
          return;
        }
      }
    }
  });
  return matched;
}
