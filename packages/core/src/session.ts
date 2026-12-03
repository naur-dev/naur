// The session builder (spec section 11): which regions to drill, in what order, how many fit
// the time budget, and which drill type each gets. Pure.

import type { DrillType } from './scheduler.ts';
import { isDue } from './scheduler.ts';
import type { Card, ReviewRecord } from './store.ts';

export interface QueueRegion {
  id: string;
  /** Risk weight w (section 8). */
  weight: number;
  /** Share of the region written by agents (0..1). */
  agentShare: number;
  state: 'agent' | 'mixed' | 'human';
  /** Retrievability now (with partial forgetting applied). */
  retrievability: number;
}

export interface QueueItem {
  regionId: string;
  /**
   * "due": a card due for review; "new": an agent region with no card yet; "extra": a region
   * that is not due, offered only for an explain drill (never in place of an objective one).
   */
  kind: 'due' | 'new' | 'extra';
  /** Due: w × share × (1 − R). New: w × share (highest risk first). */
  priority: number;
}

export interface QueueOptions {
  now: Date;
  desiredRetention: number;
  /** [drills].new_per_day. */
  newPerDay: number;
  /** New cards already started today (they count against new_per_day). */
  newToday: number;
}

const byPriority = (a: QueueItem, b: QueueItem) =>
  b.priority - a.priority || (a.regionId < b.regionId ? -1 : a.regionId > b.regionId ? 1 : 0);

/**
 * Due cards sorted by w × share × (1 − R), then new cards (agent regions with no card) up to
 * new_per_day, highest risk first (section 11).
 */
export function buildQueue(
  regions: readonly QueueRegion[],
  cards: ReadonlyMap<string, Card>,
  options: QueueOptions,
): QueueItem[] {
  const due: QueueItem[] = [];
  const fresh: QueueItem[] = [];
  for (const r of regions) {
    const card = cards.get(r.id);
    if (card) {
      if (isDue(card, options.now, options.desiredRetention)) {
        due.push({
          regionId: r.id,
          kind: 'due',
          priority: r.weight * r.agentShare * (1 - r.retrievability),
        });
      }
    } else if (r.state === 'agent') {
      fresh.push({ regionId: r.id, kind: 'new', priority: r.weight * r.agentShare });
    }
  }
  const room = Math.max(0, options.newPerDay - options.newToday);
  return [...due.sort(byPriority), ...fresh.sort(byPriority).slice(0, room)];
}

/** The local calendar day of a time, "YYYY-M-D". */
function localDay(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** Regions whose first ever review was today (local time): new cards started today. */
export function newCardsToday(reviews: readonly ReviewRecord[], now: Date): number {
  const first = new Map<string, number>();
  for (const r of reviews) {
    const t = Date.parse(r.at);
    if (Number.isNaN(t)) continue;
    const seen = first.get(r.regionId);
    if (seen === undefined || t < seen) first.set(r.regionId, t);
  }
  const today = localDay(now);
  return [...first.values()].filter((t) => localDay(new Date(t)) === today).length;
}

/** The user's median answer time for a drill type, or undefined with no reviews of it. */
export function medianMs(reviews: readonly ReviewRecord[], type: DrillType): number | undefined {
  const times = reviews
    .filter((r) => r.drillType === type && !r.subjective)
    .map((r) => r.ms)
    .sort((a, b) => a - b);
  if (times.length === 0) return undefined;
  const mid = Math.floor(times.length / 2);
  return times.length % 2 === 1
    ? (times[mid] as number)
    : ((times[mid - 1] as number) + (times[mid] as number)) / 2;
}

export interface DrillMix {
  spot_bug: number;
  call_path: number;
  predict_output: number;
}

const MIX_KEY = {
  'spot-bug': 'spot_bug',
  'call-path': 'call_path',
  'predict-output': 'predict_output',
} as const;

/**
 * The drill type for the next region: of the types it has, the one furthest below its target
 * share of the drills so far (60/20/20 by default). Ties go to the order spot-bug, call-path,
 * predict-output. Undefined when the region has none.
 */
export function chooseDrillType(
  available: readonly DrillType[],
  done: Readonly<Record<DrillType, number>>,
  mix: DrillMix,
): DrillType | undefined {
  const total = Object.values(done).reduce((a, b) => a + b, 0) + 1;
  let best: DrillType | undefined;
  let bestGap = Number.NEGATIVE_INFINITY;
  for (const type of ['spot-bug', 'call-path', 'predict-output'] as const) {
    if (!available.includes(type)) continue;
    const gap = mix[MIX_KEY[type]] - done[type] / total;
    if (gap > bestGap + 1e-12) {
      best = type;
      bestGap = gap;
    }
  }
  return best;
}

/** How long an objective drill keeps counting for the explain rule (section 10.4). */
export const EXPLAIN_WINDOW_DAYS = 7;

/**
 * True when an explain drill may be asked for a region (section 10.4): an explain drill never
 * replaces an objective one, so the region must have had an objective (non-subjective) review
 * in the last 7 days.
 */
export function explainAllowed(
  regionId: string,
  reviews: readonly ReviewRecord[],
  now: Date,
): boolean {
  const since = now.getTime() - EXPLAIN_WINDOW_DAYS * 86_400_000;
  return reviews.some((r) => r.regionId === regionId && !r.subjective && Date.parse(r.at) >= since);
}
