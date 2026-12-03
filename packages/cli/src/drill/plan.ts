// Planning a session (spec section 11): walk the queue, give each region the drill type the
// mix needs most among those it has, and stop when the estimated times fill the budget.
// Explain drills (AI layer) are extras: they come from regions that are not due, take at most
// EXPLAIN_SHARE of the session, and never replace a due or new region's objective drill.
import {
  chooseDrillType,
  DEFAULT_DRILL_MS,
  type DrillMix,
  type DrillType,
  medianMs,
  type QueueItem,
  type ReviewRecord,
} from '@naur/core';
import type { SessionDrill } from '@naur/drills';

/** Regions tried at most, so a queue of regions with no drill ready stays quick. */
export const MAX_REGIONS_TRIED = 60;

export type Built = Partial<Record<DrillType, SessionDrill>>;

/** With explain drills on, at most this share of a session is explain drills (section 11). */
export const EXPLAIN_SHARE = 0.2;

export interface PlanOptions {
  budgetMs: number;
  mix: DrillMix;
  reviews: readonly ReviewRecord[];
  /** --type: only this drill type. */
  only?: DrillType;
  /** Regions that are not due, for explain drills only (kind "extra"), best first. */
  extras?: readonly QueueItem[];
}

type Planned<T> = { item: QueueItem; drill: SessionDrill; extra: T };

/** The queue items that get a drill, each with the drill, in queue order. */
export async function planSession<T>(
  queue: readonly QueueItem[],
  build: (item: QueueItem) => Promise<{ built: Built; extra: T } | undefined>,
  options: PlanOptions,
): Promise<Planned<T>[]> {
  const done: Record<DrillType, number> = {
    'spot-bug': 0,
    'call-path': 0,
    'predict-output': 0,
    explain: 0,
  };
  const plan: Planned<T>[] = [];
  let used = 0;
  let tried = 0;
  const full = () => used >= options.budgetMs || tried >= MAX_REGIONS_TRIED;
  const add = (p: Planned<T>, type: DrillType) => {
    plan.push(p);
    done[type]++;
    used += medianMs(options.reviews, type) ?? DEFAULT_DRILL_MS;
  };

  const extras = [...(options.extras ?? [])];
  /** Adds the next extra region's explain drill; false when there is none left. */
  const addExplain = async (): Promise<boolean> => {
    while (extras.length > 0 && !full()) {
      const item = extras.shift() as QueueItem;
      tried++;
      const result = await build(item);
      const drill = result?.built.explain;
      if (result && drill) {
        add({ item, drill, extra: result.extra }, 'explain');
        return true;
      }
    }
    return false;
  };

  // --type explain: only explain drills, all from extras.
  if (options.only === 'explain') {
    while (!full() && (await addExplain()));
    return plan;
  }

  for (const item of queue) {
    if (full()) break;
    // One explain drill in every 1 / EXPLAIN_SHARE drills, never the first.
    const sofar = Object.values(done).reduce((a, b) => a + b, 0);
    if (extras.length > 0 && done.explain + 1 <= EXPLAIN_SHARE * (sofar + 1)) {
      await addExplain();
      if (full()) break;
    }
    tried++;
    const result = await build(item);
    if (!result) continue;
    const available = (Object.keys(result.built) as DrillType[]).filter(
      (t) => t !== 'explain' && (options.only === undefined || t === options.only),
    );
    const type = chooseDrillType(available, done, options.mix);
    const drill = type ? result.built[type] : undefined;
    if (!type || !drill) continue;
    add({ item, drill, extra: result.extra }, type);
  }
  return plan;
}
