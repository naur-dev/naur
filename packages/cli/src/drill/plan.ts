// Planning a session (spec section 11): walk the queue, give each region the drill type the
// mix needs most among those it has, and stop when the estimated times fill the budget.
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

export type Built = Partial<Record<Exclude<DrillType, 'explain'>, SessionDrill>>;

export interface PlanOptions {
  budgetMs: number;
  mix: DrillMix;
  reviews: readonly ReviewRecord[];
  /** --type: only this drill type. */
  only?: Exclude<DrillType, 'explain'>;
}

/** The queue items that get a drill, each with the drill, in queue order. */
export async function planSession<T>(
  queue: readonly QueueItem[],
  build: (item: QueueItem) => Promise<{ built: Built; extra: T } | undefined>,
  options: PlanOptions,
): Promise<{ item: QueueItem; drill: SessionDrill; extra: T }[]> {
  const done: Record<DrillType, number> = {
    'spot-bug': 0,
    'call-path': 0,
    'predict-output': 0,
    explain: 0,
  };
  const plan: { item: QueueItem; drill: SessionDrill; extra: T }[] = [];
  let used = 0;
  let tried = 0;
  for (const item of queue) {
    if (used >= options.budgetMs || tried >= MAX_REGIONS_TRIED) break;
    tried++;
    const result = await build(item);
    if (!result) continue;
    const available = (Object.keys(result.built) as Exclude<DrillType, 'explain'>[]).filter(
      (t) => options.only === undefined || t === options.only,
    );
    const type = chooseDrillType(available, done, options.mix);
    const drill = type ? result.built[type as Exclude<DrillType, 'explain'>] : undefined;
    if (!type || !drill) continue;
    plan.push({ item, drill, extra: result.extra });
    done[type]++;
    used += medianMs(options.reviews, type) ?? DEFAULT_DRILL_MS;
  }
  return plan;
}
