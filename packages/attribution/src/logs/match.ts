// Matching current lines against agent write events (spec section 6.3, steps 5 and 7).
import type { AgentId } from '@naur/core';
import { lineFingerprints, normaliseLine, singleLineFingerprint } from './fingerprint.ts';

/** One write event, reduced to what matching needs (no code is kept). */
export interface SessionEvent {
  agent: AgentId;
  /** When the agent wrote it, in Unix milliseconds. */
  time: number;
  /** Fingerprints of the lines the event added. */
  fingerprints: ReadonlySet<string>;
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

  prints.forEach((neighbourPrints, index) => {
    if (!neighbourPrints) return;
    const own = [
      ...neighbourPrints,
      singleLineFingerprint(normaliseLine(lines[index] ?? '') ?? ''),
    ];
    const origin = origins[index];
    const latest =
      !origin || origin.time === 0 ? Number.POSITIVE_INFINITY : origin.time * 1000 + tolerance;
    const event = sorted.find((e) => e.time <= latest && own.some((p) => e.fingerprints.has(p)));
    if (event) matched.set(index, event.agent);
  });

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
