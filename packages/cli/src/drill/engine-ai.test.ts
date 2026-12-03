// Phase 10 acceptance: explain reviews are stored with subjective: true and never rated Easy
// (spec section 10.4). Also: a failed grading saves nothing, AI hints fall back to the
// structural hint, and "why it matters" comes only with the AI layer.
import type { Card } from '@naur/core';
import { describe, expect, it } from 'vitest';
import { drills, explainDrill, fakeAi, testSession } from '../ui/session-fixture.ts';
import { DrillSessionError } from './engine.ts';

describe('explain drills (section 10.4)', () => {
  for (const score of [0, 1, 2, 3] as const) {
    it(`grade ${score}: saved as subjective, graded by the AI, and never Easy however fast`, async () => {
      const { ai } = fakeAi({ score });
      const { session, saved } = testSession([], [explainDrill()], ai);
      session.current();
      // Answered at once: as fast as possible, which would be Easy for an objective drill.
      const feedback = await session.answerExplain('It adds up the items and adds VAT on top.');
      expect(feedback.grade?.score).toBe(score);
      expect(feedback.rating).toBe([1, 2, 3, 3][score]);
      expect(feedback.outcome).toBe(score >= 2 ? 'correct' : score === 1 ? 'partial' : 'wrong');
      expect(saved.reviews).toEqual([
        expect.objectContaining({
          drillType: 'explain',
          subjective: true,
          gradedBy: 'ai',
          rating: [1, 2, 3, 3][score],
          correct: score >= 2,
        }),
      ]);
      expect(saved.reviews[0]?.rating).not.toBe(4);
      expect(saved.cards).toHaveLength(1);
    });
  }

  it('never moves the next objective drill, and times the user, not the AI', async () => {
    const due = '2026-12-09T10:00:00.000Z';
    const card: Card = {
      schemaVersion: 2,
      regionId: 'a',
      stability: 7,
      difficulty: 5,
      lastReview: '2026-12-01T10:00:00.000Z',
      reps: 2,
      lapses: 0,
      source: 'review',
      state: 'review',
      due,
    };
    const { ai } = fakeAi({ score: 3 });
    const { session, saved, advance } = testSession([], [explainDrill()], ai, card);
    session.current();
    advance(40_000); // the user writes for 40 s
    const slow = {
      ...ai,
      grade: async (...args: Parameters<typeof ai.grade>) => {
        advance(30_000); // the AI takes 30 s
        return ai.grade(...args);
      },
    };
    const timed = testSession([], [explainDrill()], slow, card);
    timed.session.current();
    timed.advance(40_000);
    const feedback = await timed.session.answerExplain('It adds up the items and the VAT.');
    expect(feedback.ms).toBe(40_000);
    expect(timed.saved.reviews[0]?.ms).toBe(40_000);
    // The card is still due when it was: a good AI grade does not push the real check away.
    await session.answerExplain('It adds up the items and the VAT.');
    expect(saved.cards[0]?.due).toBe(due);
    expect(saved.cards[0]?.stability).toBeGreaterThan(0);
  });

  it('with a hint, a good explanation is Hard', async () => {
    const { ai } = fakeAi({ score: 3 });
    const { session } = testSession([], [explainDrill()], ai);
    session.current();
    expect(await session.smartHint()).toBe('Think about what happens to an item with no quantity.');
    expect((await session.answerExplain('It adds up the items and the VAT.')).rating).toBe(2);
  });

  it('saves nothing when grading fails, and keeps the drill open to try again', async () => {
    const { ai, calls } = fakeAi({ score: 2, fail: 'not logged in' });
    const { session, saved } = testSession([], [explainDrill()], ai);
    session.current();
    await expect(session.answerExplain('It adds up the items.')).rejects.toThrow('not logged in');
    expect(saved.reviews).toEqual([]);
    expect(session.current()?.drill.type).toBe('explain');
    expect(calls.grade).toBe(1);
  });

  it('needs the AI layer, and the right method per drill type', async () => {
    const { session } = testSession([], [explainDrill()]);
    session.current();
    await expect(session.answerExplain('text text text')).rejects.toThrow(DrillSessionError);
    await expect(session.answer({ line: 1 })).rejects.toThrow(/answerExplain/);
    const objective = testSession([], drills, fakeAi().ai).session;
    objective.current();
    await expect(objective.answerExplain('text text text')).rejects.toThrow(/only for explain/);
  });
});

describe('AI hints and "why it matters"', () => {
  it('use the AI layer when it is on, and fall back when it fails or is off', async () => {
    const on = testSession([], drills, fakeAi().ai).session;
    on.current();
    expect(await on.smartHint()).toBe('Think about what happens to an item with no quantity.');
    expect(on.usedHint).toBe(true);
    const planned = on.current();
    expect(await on.whyItMatters(planned as NonNullable<typeof planned>)).toMatch(/free items/);

    const broken = fakeAi().ai;
    broken.hint = async () => {
      throw new Error('timeout');
    };
    const fallback = testSession([], drills, broken).session;
    fallback.current();
    expect(await fallback.smartHint()).toBe('Look closely at the comparisons.');

    const off = testSession([], drills).session;
    off.current();
    expect(await off.smartHint()).toBe('Look closely at the comparisons.');
    expect(off.aiLabel).toBeUndefined();
    const p = off.current();
    expect(await off.whyItMatters(p as NonNullable<typeof p>)).toBeUndefined();
  });
});
