import type { QueueItem, ReviewRecord } from '@naur/core';
import type { SessionDrill } from '@naur/drills';
import { describe, expect, it } from 'vitest';
import { MAX_REGIONS_TRIED, planSession } from './plan.ts';

const item = (id: string): QueueItem => ({ regionId: id, kind: 'due', priority: 1 });
const fake = (type: SessionDrill['type']) => ({ type }) as SessionDrill;
const mix = { spot_bug: 0.6, call_path: 0.2, predict_output: 0.2 };

describe('planning a session (section 11)', () => {
  it('fills the budget, skips regions without drills and follows the mix', async () => {
    const queue = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(item);
    const plan = await planSession(
      queue,
      async (q) =>
        q.regionId === 'b'
          ? undefined
          : {
              built: {
                'spot-bug': fake('spot-bug'),
                'call-path': fake('call-path'),
                'predict-output': fake('predict-output'),
              },
              extra: q.regionId,
            },
      { budgetMs: 240_000, mix, reviews: [] },
    );
    // 60 s each by default: 4 drills fill 4 minutes; b had none.
    expect(plan.map((p) => p.extra)).toEqual(['a', 'c', 'd', 'e']);
    // 60/20/20: after spot-bug and call-path, spot-bug is furthest below its share.
    expect(plan.map((p) => p.drill.type)).toEqual([
      'spot-bug',
      'call-path',
      'spot-bug',
      'predict-output',
    ]);
  });

  it('uses the median time per type, and --type limits the choice', async () => {
    const reviews = [30_000, 30_000].map(
      (ms) => ({ drillType: 'spot-bug', ms, subjective: false }) as ReviewRecord,
    );
    const queue = ['a', 'b', 'c', 'd', 'e'].map(item);
    const plan = await planSession(
      queue,
      async () => ({
        built: { 'spot-bug': fake('spot-bug'), 'call-path': fake('call-path') },
        extra: 0,
      }),
      { budgetMs: 120_000, mix, reviews, only: 'spot-bug' },
    );
    expect(plan).toHaveLength(4);
    expect(plan.every((p) => p.drill.type === 'spot-bug')).toBe(true);
  });

  it('stops trying after a bounded number of regions with nothing ready', async () => {
    let tried = 0;
    const queue = Array.from({ length: 500 }, (_, i) => item(String(i)));
    const plan = await planSession(
      queue,
      async () => {
        tried++;
        return undefined;
      },
      { budgetMs: 300_000, mix, reviews: [] },
    );
    expect(plan).toEqual([]);
    expect(tried).toBe(MAX_REGIONS_TRIED);
  });
});

describe('explain drills in a session (sections 10.4, 11)', () => {
  const extra = (id: string): QueueItem => ({ regionId: id, kind: 'extra', priority: 1 });
  // Every region could have an explain drill; only extras may use it.
  const build = async (q: QueueItem) => ({
    built: { 'spot-bug': fake('spot-bug'), explain: fake('explain') },
    extra: q.regionId,
  });

  it('are extras: a fifth of the session at most, never the first, never a due drill', async () => {
    const queue = Array.from({ length: 10 }, (_, i) => item(`due${i}`));
    const extras = ['x1', 'x2', 'x3', 'x4'].map(extra);
    const plan = await planSession(queue, build, { budgetMs: 600_000, mix, reviews: [], extras });
    expect(plan).toHaveLength(10);
    // The first drill is objective; one in five is explain.
    expect(plan[0]?.drill.type).toBe('spot-bug');
    const explains = plan.filter((p) => p.drill.type === 'explain');
    expect(explains.map((p) => p.extra)).toEqual(['x1', 'x2']);
    // Every due region got its objective drill, in queue order.
    expect(plan.filter((p) => p.item.kind === 'due').map((p) => p.drill.type)).toEqual(
      Array(8).fill('spot-bug'),
    );
    expect(plan.map((p) => p.extra).slice(0, 5)).toEqual(['due0', 'due1', 'due2', 'due3', 'x1']);
  });

  it('none without extras, and --type explain takes only extras', async () => {
    const queue = Array.from({ length: 6 }, (_, i) => item(`due${i}`));
    const none = await planSession(queue, build, { budgetMs: 600_000, mix, reviews: [] });
    expect(none.some((p) => p.drill.type === 'explain')).toBe(false);
    const only = await planSession(queue, build, {
      budgetMs: 600_000,
      mix,
      reviews: [],
      only: 'explain',
      extras: [extra('x1'), extra('x2')],
    });
    expect(only.map((p) => p.extra)).toEqual(['x1', 'x2']);
    // An extra whose explain drill could not be built is passed over.
    const some = await planSession(
      queue,
      async (q) => (q.regionId === 'x1' ? { built: {}, extra: q.regionId } : build(q)),
      { budgetMs: 600_000, mix, reviews: [], only: 'explain', extras: [extra('x1'), extra('x2')] },
    );
    expect(some.map((p) => p.extra)).toEqual(['x2']);
  });
});
