import type { Card, CoverageSnapshot, ReviewRecord, SessionRecord } from '@naur/core';
import type { SessionDrill } from '@naur/drills';
import { describe, expect, it } from 'vitest';
import type { MeasuredRegion } from '../measure/index.ts';
import { DrillSession, DrillSessionError, type PlannedDrill, shownCode } from './engine.ts';

const START = new Date('2026-12-02T10:00:00.000Z');

function measured(id: string, extra: Partial<MeasuredRegion> = {}): MeasuredRegion {
  return {
    id,
    file: `src/${id}.ts`,
    name: id,
    qualifiedName: id,
    state: 'agent',
    agentShare: 1,
    weight: 4,
    retrievability: 0,
    loc: 5,
    agentLines: 5,
    highConfidenceAgentLines: 5,
    lang: 'ts',
    kind: 'function',
    startLine: 1,
    endLine: 6,
    confidence: 'high',
    agents: ['claude-code'],
    churn90d: 0,
    callers: 0,
    testGap: 0,
    memory: 'none',
    contentHash: `hash-${id}`,
    ...extra,
  } as MeasuredRegion;
}

function spot(id: string): SessionDrill {
  return {
    type: 'spot-bug',
    drill: {
      id: `d-${id}`,
      type: 'spot-bug',
      regionId: id,
      verified: true,
      prompt: { question: 'Which line?', file: `src/${id}.ts`, firstLine: 1, lines: ['a', 'b'] },
    },
    answer: {
      operator: 'boundary',
      changed: [2, 2],
      originalLines: ['if (x > 0)'],
      mutatedLines: ['if (x >= 0)'],
      caughtBy: ['t > catches it'],
    },
  };
}

function setup(ids: string[], options: { budgetMs?: number; sessions?: SessionRecord[] } = {}) {
  let t = START.getTime();
  const written = {
    cards: [] as Card[],
    reviews: [] as ReviewRecord[],
    sessions: [] as SessionRecord[],
    snapshots: [] as CoverageSnapshot[],
  };
  const regions = ids.map((id) => measured(id));
  const plan: PlannedDrill[] = regions.map((region) => ({
    region,
    kind: 'new',
    drill: spot(region.id),
    lineHashes: ['0000aaaa'],
    code: { firstLine: 1, lines: ['a', 'b'] },
  }));
  const session = new DrillSession({
    plan,
    regions: [...regions, measured('untouched', { retrievability: 0.5 })],
    reviews: [],
    sessions: options.sessions ?? [],
    snapshots: [],
    budgetMs: options.budgetMs ?? 300_000,
    desiredRetention: 0.9,
    clock: () => new Date(t),
    writer: {
      card: async (c) => void written.cards.push(c),
      review: async (r) => void written.reviews.push(r),
      session: async (s) => void written.sessions.push(s),
      snapshot: async (s) => void written.snapshots.push(s),
    },
  });
  return { session, written, advance: (ms: number) => (t += ms) };
}

describe('a drill session', () => {
  it('times, rates and saves each answer, then sums up the session', async () => {
    const { session, written, advance } = setup(['a', 'b', 'c']);
    expect(session.startInfo()).toMatchObject({ drills: 3, minutes: 5, fresh: 3, due: 0 });
    expect(session.current()?.region.id).toBe('a');
    advance(20_000);
    const first = await session.answer({ line: 2 });
    expect(first).toMatchObject({ outcome: 'correct', rating: 4, ms: 20_000, usedHint: false });
    expect(written.reviews[0]).toMatchObject({
      regionId: 'a',
      drillType: 'spot-bug',
      operator: 'boundary',
      correct: true,
      ms: 20_000,
      rating: 4,
    });
    // The new card carries the code it was learned on (for partial forgetting).
    expect(written.cards[0]).toMatchObject({
      regionId: 'a',
      contentHash: 'hash-a',
      lineHashes: ['0000aaaa'],
      reps: 1,
    });
    expect(first.nextDue.getTime()).toBeGreaterThan(START.getTime());

    session.current();
    expect(session.hint()).toBe('Look closely at the comparisons.');
    advance(30_000);
    expect((await session.answer({ line: 2 })).rating).toBe(2);
    session.current();
    session.skip();
    expect(session.over).toBe(true);

    const end = await session.finish(true);
    expect(end).toMatchObject({ right: 2, wrong: 0, skipped: 1, streak: 1, completed: true });
    expect(end.coverageBefore).toBeCloseTo(0.5 / 4, 12);
    // a and b were just reviewed (R just under 1 seconds later); c was skipped and
    // "untouched" is unchanged.
    expect(end.coverageAfter).toBeCloseTo(2.5 / 4, 4);
    expect(end.todayChange).toBeCloseTo(0.5, 4);
    expect(written.sessions).toEqual([
      {
        schemaVersion: 1,
        startedAt: START.toISOString(),
        endedAt: new Date(START.getTime() + 50_000).toISOString(),
        drills: 2,
        completed: true,
      },
    ]);
    expect(written.snapshots[0]).toMatchObject({ curve: 'fsrs-6', schemaVersion: 2 });
    expect(written.snapshots[0]?.coverage).toBe(end.coverageAfter);
    expect(await session.finish(true)).toBe(end);
  });

  it('rates a wrong line Again', async () => {
    const { session } = setup(['a']);
    session.current();
    expect(await session.answer({ line: 1 })).toMatchObject({ outcome: 'wrong', rating: 1 });
  });

  it('ends when the time budget is used, and a quit session does not count for the streak', async () => {
    const { session, written, advance } = setup(['a', 'b', 'c'], { budgetMs: 60_000 });
    session.current();
    advance(61_000);
    await session.answer({ line: 2 });
    expect(session.over).toBe(true);
    expect(session.current()).toBeUndefined();
    const end = await session.finish(false);
    expect(end).toMatchObject({ completed: false, streak: 0 });
    expect(written.sessions[0]?.completed).toBe(false);
  });

  it('gives no streak day and no snapshot when every drill was skipped', async () => {
    const { session, written } = setup(['a', 'b']);
    session.current();
    session.skip();
    session.current();
    session.skip();
    const end = await session.finish(true);
    expect(end).toMatchObject({ completed: false, streak: 0, skipped: 2 });
    expect(written.snapshots).toEqual([]);
    expect(written.sessions[0]).toMatchObject({ drills: 0, completed: false });
  });

  it('starts the time budget at the first drill, not on the start screen', async () => {
    const { session, written, advance } = setup(['a', 'b'], { budgetMs: 60_000 });
    advance(10 * 60_000); // ten minutes on the start screen
    expect(session.over).toBe(false);
    expect(session.current()?.region.id).toBe('a');
    expect(session.timeLeftMs()).toBe(60_000);
    advance(5_000);
    await session.answer({ line: 2 });
    await session.finish(true);
    // The session record starts when the drills did.
    expect(written.sessions[0]?.startedAt).toBe(new Date(START.getTime() + 600_000).toISOString());
  });

  it('records the same snapshot as naur status, with baseline and agents', async () => {
    const { session, written } = setup(['a']);
    session.current();
    await session.answer({ line: 2 });
    await session.finish(true);
    expect(written.snapshots[0]).toMatchObject({
      baseline: null,
      agents: ['claude-code'],
      regions: { agent: 2, mixed: 0, human: 0 },
      agentShare: 1,
    });
  });

  it('refuses an answer when no drill is open, with a named error', async () => {
    const { session } = setup([]);
    await expect(session.answer({ line: 1 })).rejects.toThrow(DrillSessionError);
  });

  it('shows the planted bug for spot the bug, the function for call path', () => {
    const planned = {
      drill: spot('a'),
      code: { firstLine: 7, lines: ['original'] },
    } as unknown as PlannedDrill;
    expect(shownCode(planned)).toEqual({
      question: 'Which line?',
      file: 'src/a.ts',
      firstLine: 1,
      lines: ['a', 'b'],
    });
    const path = {
      drill: {
        type: 'call-path',
        drill: { prompt: { question: 'q', mode: 'choose-all', options: [] } },
      },
      code: { firstLine: 7, lines: ['original'] },
    } as unknown as PlannedDrill;
    expect(shownCode(path)).toEqual({ firstLine: 7, lines: ['original'] });
  });
});
