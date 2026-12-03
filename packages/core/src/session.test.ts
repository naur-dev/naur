// Phase 9: the session builder (spec section 11): queue order, the new-card cap, the time
// budget from the user's median times, and the drill type mix.
import { describe, expect, it } from 'vitest';
import { reviewCard } from './scheduler.ts';
import {
  buildQueue,
  chooseDrillType,
  medianMs,
  newCardsToday,
  type QueueRegion,
} from './session.ts';
import type { Card, ReviewRecord } from './store.ts';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

const region = (id: string, weight: number, agentShare: number, r = 0): QueueRegion => ({
  id,
  weight,
  agentShare,
  state: agentShare >= 0.8 ? 'agent' : agentShare > 0.2 ? 'mixed' : 'human',
  retrievability: r,
});

describe('the queue (section 11)', () => {
  const card = (id: string, reviewedDaysAgo: number): Card =>
    reviewCard(undefined, id, 3, daysAgo(reviewedDaysAgo), { desiredRetention: 0.9 });

  it('puts due cards first by w × share × (1 − R), then new agent regions by risk', () => {
    const cards = new Map([
      ['dueSmall', card('dueSmall', 60)],
      ['dueBig', card('dueBig', 60)],
      ['notDue', card('notDue', 0)],
    ]);
    const regions = [
      region('dueSmall', 2, 1, 0.5),
      region('dueBig', 10, 1, 0.5),
      region('notDue', 50, 1, 0.99),
      region('newLow', 3, 1),
      region('newHigh', 9, 0.9),
      region('human', 40, 0),
      region('mixed', 40, 0.5),
    ];
    const queue = buildQueue(regions, cards, {
      now: NOW,
      desiredRetention: 0.9,
      newPerDay: 5,
      newToday: 0,
    });
    expect(queue.map((q) => [q.regionId, q.kind])).toEqual([
      ['dueBig', 'due'],
      ['dueSmall', 'due'],
      ['newHigh', 'new'],
      ['newLow', 'new'],
    ]);
    expect(queue[0]?.priority).toBeCloseTo(10 * 1 * 0.5, 12);
  });

  it('caps new cards at new_per_day, counting those already started today', () => {
    const regions = ['a', 'b', 'c', 'd'].map((id, i) => region(id, 10 - i, 1));
    const options = { now: NOW, desiredRetention: 0.9, newPerDay: 3 };
    expect(buildQueue(regions, new Map(), { ...options, newToday: 0 })).toHaveLength(3);
    expect(buildQueue(regions, new Map(), { ...options, newToday: 2 })).toHaveLength(1);
    expect(buildQueue(regions, new Map(), { ...options, newToday: 5 })).toHaveLength(0);
  });

  it('treats a reset card (code rewritten) as due at once', () => {
    const reset: Card = { ...card('r', 1), stability: 0, reps: 0 };
    const queue = buildQueue([region('r', 4, 1, 0)], new Map([['r', reset]]), {
      now: NOW,
      desiredRetention: 0.9,
      newPerDay: 0,
      newToday: 0,
    });
    expect(queue.map((q) => q.kind)).toEqual(['due']);
  });
});

const review = (type: ReviewRecord['drillType'], ms: number, at: Date, id = 'r'): ReviewRecord => ({
  schemaVersion: 2,
  regionId: id,
  drillType: type,
  correct: true,
  usedHint: false,
  ms,
  rating: 3,
  subjective: false,
  at: at.toISOString(),
});

describe('times and counts from past reviews', () => {
  it('takes the median time per drill type', () => {
    const reviews = [
      review('spot-bug', 30_000, NOW),
      review('spot-bug', 10_000, NOW),
      review('spot-bug', 90_000, NOW),
      review('call-path', 20_000, NOW),
      review('call-path', 40_000, NOW),
    ];
    expect(medianMs(reviews, 'spot-bug')).toBe(30_000);
    expect(medianMs(reviews, 'call-path')).toBe(30_000);
    expect(medianMs(reviews, 'predict-output')).toBeUndefined();
  });

  it('counts regions whose first review was today', () => {
    const today = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), 9);
    const reviews = [
      review('spot-bug', 1, daysAgo(3), 'old'),
      review('spot-bug', 1, today, 'old'),
      review('spot-bug', 1, today, 'fresh'),
      review('spot-bug', 1, today, 'fresh'),
      review('call-path', 1, today, 'fresh2'),
    ];
    expect(newCardsToday(reviews, NOW)).toBe(2);
  });
});

describe('the drill type mix (60/20/20)', () => {
  const mix = { spot_bug: 0.6, call_path: 0.2, predict_output: 0.2 };
  it('picks the available type furthest below its share', () => {
    const all = ['spot-bug', 'call-path', 'predict-output'] as const;
    const done = { 'spot-bug': 0, 'call-path': 0, 'predict-output': 0, explain: 0 };
    const picks: string[] = [];
    for (let i = 0; i < 10; i++) {
      const t = chooseDrillType([...all], done, mix);
      picks.push(t as string);
      done[t as keyof typeof done]++;
    }
    expect(picks.filter((p) => p === 'spot-bug')).toHaveLength(6);
    expect(picks.filter((p) => p === 'call-path')).toHaveLength(2);
    expect(picks.filter((p) => p === 'predict-output')).toHaveLength(2);
    expect(picks[0]).toBe('spot-bug');
  });

  it('falls back to what a region has, and to nothing when it has none', () => {
    const done = { 'spot-bug': 5, 'call-path': 0, 'predict-output': 0, explain: 0 };
    expect(chooseDrillType(['spot-bug'], done, mix)).toBe('spot-bug');
    expect(chooseDrillType(['spot-bug', 'call-path'], done, mix)).toBe('call-path');
    expect(chooseDrillType([], done, mix)).toBeUndefined();
  });
});

describe('the explain rule (section 10.4)', () => {
  it('allows an explain drill only after an objective review in the last 7 days', async () => {
    const { explainAllowed } = await import('./session.ts');
    const objective = review('spot-bug', 1, daysAgo(3), 'r');
    const old = review('spot-bug', 1, daysAgo(8), 'r');
    const subjective = { ...review('explain', 1, daysAgo(1), 'r'), subjective: true };
    expect(explainAllowed('r', [objective], NOW)).toBe(true);
    expect(explainAllowed('r', [old], NOW)).toBe(false);
    expect(explainAllowed('r', [subjective], NOW)).toBe(false);
    expect(explainAllowed('other', [objective], NOW)).toBe(false);
  });
});
