// Phase 9: FSRS scheduling (spec sections 10.5 and 11) and partial forgetting (section 7.1).
// Acceptance: retrievability falls correctly over simulated time (a property test over random
// cards and review histories, checked against ts-fsrs itself).
import { createEmptyCard, fsrs, type Grade } from 'ts-fsrs';
import { describe, expect, it } from 'vitest';
import { daysUntil, retrievability } from './retrievability.ts';
import {
  applyCodeChange,
  cardRetrievability,
  isDue,
  lineFingerprints,
  lineSimilarity,
  ratingFor,
  reviewCard,
} from './scheduler.ts';
import type { Card } from './store.ts';

/** A small seeded random, so failures repeat. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.UTC(2026, 0, 1) + days * DAY);

describe('ratings from answers (section 10.5)', () => {
  const base = { drillType: 'spot-bug' as const, usedHint: false, medianMs: 40_000 };
  it('maps wrong, hard, good and easy', () => {
    expect(ratingFor({ ...base, outcome: 'wrong', ms: 10_000 })).toBe(1);
    expect(ratingFor({ ...base, outcome: 'partial', ms: 10_000 })).toBe(2);
    expect(ratingFor({ ...base, outcome: 'correct', usedHint: true, ms: 10_000 })).toBe(2);
    // Slower than 2× the median: Hard.
    expect(ratingFor({ ...base, outcome: 'correct', ms: 80_001 })).toBe(2);
    expect(ratingFor({ ...base, outcome: 'correct', ms: 80_000 })).toBe(3);
    expect(ratingFor({ ...base, outcome: 'correct', ms: 20_000 })).toBe(3);
    // Faster than half the median, no hint: Easy.
    expect(ratingFor({ ...base, outcome: 'correct', ms: 19_999 })).toBe(4);
  });

  it('never gives Easy for explain drills, and uses 60 s while there is no median', () => {
    expect(ratingFor({ ...base, drillType: 'explain', outcome: 'correct', ms: 1_000 })).toBe(3);
    const noMedian = { drillType: 'call-path' as const, usedHint: false };
    expect(ratingFor({ ...noMedian, outcome: 'correct', ms: 29_999 })).toBe(4);
    expect(ratingFor({ ...noMedian, outcome: 'correct', ms: 120_001 })).toBe(2);
  });
});

describe('reviews through ts-fsrs', () => {
  it('starts a card on its first review and schedules it in the future', () => {
    const card = reviewCard(undefined, 'r1', 3, at(0), { desiredRetention: 0.9 });
    expect(card).toMatchObject({ schemaVersion: 2, regionId: 'r1', reps: 1, source: 'review' });
    expect(card.stability).toBeGreaterThan(0);
    expect(Date.parse(card.due as string)).toBeGreaterThan(at(0).getTime());
    expect(card.lastReview).toBe(at(0).toISOString());
  });

  it('matches ts-fsrs on the same history', () => {
    const scheduler = fsrs({ request_retention: 0.9, enable_short_term: false });
    let theirs = createEmptyCard(at(0));
    let ours: Card | undefined;
    const ratings = [3, 3, 1, 4, 2, 3] as const;
    let day = 0;
    for (const rating of ratings) {
      theirs = scheduler.next(theirs, at(day), rating as Grade).card;
      ours = reviewCard(ours, 'r', rating, at(day), { desiredRetention: 0.9 });
      expect(ours.stability).toBeCloseTo(theirs.stability, 9);
      expect(ours.difficulty).toBeCloseTo(theirs.difficulty, 9);
      expect(ours.due).toBe(theirs.due.toISOString());
      day += Math.max(1, theirs.scheduled_days);
    }
    expect(ours?.lapses).toBe(1);
    expect(ours?.reps).toBe(ratings.length);
  });

  it('turns a prior card into a review card that keeps its memory', () => {
    const prior: Card = {
      schemaVersion: 2,
      regionId: 'r',
      stability: 30,
      lastReview: at(0).toISOString(),
      reps: 0,
      lapses: 0,
      source: 'prior',
    };
    const card = reviewCard(prior, 'r', 3, at(10), { desiredRetention: 0.9 });
    expect(card.source).toBe('review');
    expect(card.stability).toBeGreaterThan(30);
  });
});

describe('retrievability over simulated time (property)', () => {
  it('is 1 at review, 0.9 after one stability, never rises, and agrees with ts-fsrs', () => {
    const random = seeded(42);
    const scheduler = fsrs({ request_retention: 0.9, enable_short_term: false });
    let checked = 0;
    for (let trial = 0; trial < 300; trial++) {
      // A random history of 1 to 8 reviews at random gaps.
      let card: Card | undefined;
      let theirs = createEmptyCard(at(0));
      let day = 0;
      const reviews = 1 + Math.floor(random() * 8);
      for (let i = 0; i < reviews; i++) {
        const rating = (1 + Math.floor(random() * 4)) as 1 | 2 | 3 | 4;
        card = reviewCard(card, 'r', rating, at(day), { desiredRetention: 0.9 });
        theirs = scheduler.next(theirs, at(day), rating as Grade).card;
        day += random() * 40;
      }
      const c = card as Card;
      const reviewed = Date.parse(c.lastReview);
      expect(cardRetrievability(c, new Date(reviewed))).toBe(1);
      expect(retrievability(c.stability, c.stability)).toBeCloseTo(0.9, 9);
      let previous = 1;
      // ts-fsrs counts whole days and rounds R to 8 decimals; naur keeps the exact time.
      for (let t = 0; t <= 400; t += 1 + Math.floor(random() * 20)) {
        const now = new Date(reviewed + t * DAY);
        const r = cardRetrievability(c, now);
        expect(r).toBeGreaterThan(0);
        expect(r).toBeLessThanOrEqual(previous + 1e-12);
        expect(r).toBeCloseTo(scheduler.get_retrievability(theirs, now, false), 7);
        previous = r;
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(3000);
  });
});

describe('partial forgetting when code changes (section 7.1)', () => {
  const lines = (n: number, prefix = 'line') =>
    Array.from({ length: n }, (_, i) => `  ${prefix} ${i};`).join('\n');

  it('fingerprints lines without keeping their text, and compares them', () => {
    const prints = lineFingerprints('const a = 1;\n\n   const a = 1;  \nreturn a;');
    expect(prints).toHaveLength(3);
    expect(prints.every((p) => /^[0-9a-f]{8}$/.test(p))).toBe(true);
    expect(prints.join('')).not.toContain('const');
    // Indentation and blank lines do not count.
    expect(prints[0]).toBe(prints[1]);
    expect(lineSimilarity(prints, prints)).toBe(1);
    expect(lineSimilarity(lineFingerprints(lines(10)), lineFingerprints(lines(10, 'other')))).toBe(
      0,
    );
    // 8 of 10 lines kept, 2 changed: 2·8 / (10 + 10).
    const a = lineFingerprints(lines(10));
    const b = [...a.slice(0, 8), ...lineFingerprints(lines(2, 'new'))];
    expect(lineSimilarity(a, b)).toBeCloseTo(0.8, 12);
    expect(lineSimilarity([], [])).toBe(1);
  });

  const reviewed = (): Card => ({
    ...reviewCard(undefined, 'r', 3, at(0), { desiredRetention: 0.9 }),
    contentHash: 'old',
    lineHashes: lineFingerprints(lines(10)),
  });

  it('multiplies retrievability by the similarity at the time it is applied', () => {
    const card = reviewed();
    const b = [...(card.lineHashes as string[]).slice(0, 8), ...lineFingerprints(lines(2, 'x'))];
    const now = at(2);
    const changed = applyCodeChange(card, 'new', b, now);
    expect(changed.contentHash).toBe('new');
    expect(changed.lineHashes).toEqual(b);
    expect(cardRetrievability(changed, now)).toBeCloseTo(0.8 * cardRetrievability(card, now), 9);
    // The card is due sooner, by as much as its last review moved back.
    const moved = Date.parse(card.lastReview) - Date.parse(changed.lastReview);
    expect(moved).toBeGreaterThan(0);
    expect(Date.parse(card.due as string) - Date.parse(changed.due as string)).toBe(moved);
    // Memory strength is kept.
    expect(changed.stability).toBe(card.stability);
  });

  it('gives s × R at any later time when applied again to the stored card, as measure does', () => {
    // naur keeps the stored card until the region is drilled, and applies the change to it on
    // every run: so R is s × R of the unchanged code at whatever time it is measured.
    const card = reviewed();
    const b = [...(card.lineHashes as string[]).slice(0, 5), ...lineFingerprints(lines(5, 'x'))];
    for (const day of [1, 3, 10, 40, 200]) {
      const now = at(day);
      const r = cardRetrievability(applyCodeChange(card, 'new', b, now), now);
      expect(r).toBeCloseTo(0.5 * cardRetrievability(card, now), 9);
    }
  });

  it('resets the card below 30% similarity, and changes nothing for the same code', () => {
    const card = reviewed();
    const reset = applyCodeChange(card, 'new', lineFingerprints(lines(10, 'rewritten')), at(2));
    expect(cardRetrievability(reset, at(2))).toBe(0);
    expect(reset).toMatchObject({ stability: 0, reps: 0, contentHash: 'new' });
    expect(applyCodeChange(card, 'old', card.lineHashes as string[], at(2))).toBe(card);
  });

  it('only records the code of a card that has no fingerprints yet', () => {
    const { contentHash: _c, lineHashes: _l, ...v1 } = reviewed();
    const recorded = applyCodeChange(v1, 'h', ['abcdef01'], at(2));
    expect(recorded).toMatchObject({ contentHash: 'h', lineHashes: ['abcdef01'] });
    expect(recorded.lastReview).toBe(v1.lastReview);
  });
});

describe('due cards and the inverse curve', () => {
  it('is due at its due date, or when R falls below the desired retention without one', () => {
    const card = reviewCard(undefined, 'r', 3, at(0), { desiredRetention: 0.9 });
    const due = new Date(card.due as string);
    expect(isDue(card, new Date(due.getTime() - 1), 0.9)).toBe(false);
    expect(isDue(card, due, 0.9)).toBe(true);
    const { due: _d, ...undated } = card;
    expect(isDue(undated, at(0), 0.9)).toBe(false);
    expect(isDue(undated, at(card.stability + 1), 0.9)).toBe(true);
    expect(isDue({ ...card, stability: 0 }, at(0), 0.9)).toBe(true);
  });

  it('daysUntil inverts the forgetting curve', () => {
    for (const s of [0.5, 3, 30, 400]) {
      expect(daysUntil(0.9, s)).toBeCloseTo(s, 9);
      for (const r of [0.99, 0.7, 0.3])
        expect(retrievability(daysUntil(r, s), s)).toBeCloseTo(r, 9);
    }
    expect(daysUntil(1, 30)).toBe(0);
  });
});

describe('explain drill ratings (sections 10.4, 10.5)', () => {
  it('maps 0–3 to Again, Hard, Good, Good, and never gives Easy', async () => {
    const { explainRating } = await import('./scheduler.ts');
    expect([0, 1, 2, 3].map((s) => explainRating(s as 0 | 1 | 2 | 3, false))).toEqual([1, 2, 3, 3]);
    // A hint makes a good explanation Hard (section 10.5).
    expect([0, 1, 2, 3].map((s) => explainRating(s as 0 | 1 | 2 | 3, true))).toEqual([1, 2, 2, 2]);
    // ratingFor never gives Easy for explain either, however fast.
    expect(ratingFor({ drillType: 'explain', outcome: 'correct', usedHint: false, ms: 1 })).toBe(3);
  });
});
