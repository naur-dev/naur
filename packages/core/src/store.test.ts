import { describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  type Migration,
  parseStore,
  STORES,
  StoreVersionError,
  serialiseRecord,
} from './store.ts';

const card = {
  schemaVersion: 2,
  regionId: 'r1',
  stability: 30,
  lastReview: '2026-11-01T00:00:00.000Z',
  reps: 0,
  lapses: 0,
  source: 'prior',
};

describe('personal stores (JSONL with schemaVersion)', () => {
  it('reads valid records and reports unreadable lines without failing', () => {
    const text = [
      JSON.stringify(card),
      'not json',
      JSON.stringify({ ...card, stability: -1 }),
      '',
      JSON.stringify(card),
    ].join('\n');
    const parsed = parseStore('cards', text);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.invalidLines).toEqual([2, 3]);
    expect(parsed.migrated).toBe(false);
  });

  it('migrates old records step by step and says so', () => {
    const old = { schemaVersion: 0, regionId: 'r1', S: 12, lastReview: card.lastReview };
    const parsed = parseStore('cards', JSON.stringify(old), {
      1: MIGRATIONS.cards[1] as Migration,
      0: (r) => ({
        regionId: r.regionId,
        stability: r.S,
        lastReview: r.lastReview,
        reps: 0,
        lapses: 0,
        source: 'prior',
      }),
    });
    expect(parsed.migrated).toBe(true);
    expect(parsed.records[0]).toEqual({ ...card, stability: 12 });
  });

  it('migrates version 1 cards to version 2 unchanged apart from the version', () => {
    const parsed = parseStore('cards', JSON.stringify({ ...card, schemaVersion: 1 }));
    expect(parsed.migrated).toBe(true);
    expect(parsed.records).toEqual([card]);
  });

  it('refuses records from a newer naur', () => {
    expect(() => parseStore('cards', JSON.stringify({ ...card, schemaVersion: 3 }))).toThrow(
      StoreVersionError,
    );
  });

  it('validates every store kind', () => {
    expect(Object.keys(STORES).sort()).toEqual(['cards', 'coverage', 'reviews', 'sessions']);
    const snapshot = {
      schemaVersion: 1,
      at: '2026-11-30T00:00:00.000Z',
      coverage: null,
      baseline: 0.5,
      agentShare: 0.25,
      highConfidenceShare: 1,
      regions: { agent: 1, mixed: 0, human: 3 },
    };
    // A version 1 snapshot was made with the FSRS-4.5 curve: migrated with that label.
    expect(parseStore('coverage', JSON.stringify(snapshot)).records).toEqual([
      { ...snapshot, schemaVersion: 2, curve: 'fsrs-4.5' },
    ]);
    const review = {
      schemaVersion: 1,
      regionId: 'r',
      drillType: 'spot-bug',
      correct: true,
      usedHint: false,
      ms: 1200,
      rating: 3,
      subjective: false,
      at: '2026-11-30T00:00:00.000Z',
    };
    expect(parseStore('reviews', JSON.stringify(review)).records).toHaveLength(1);
    const session = {
      schemaVersion: 1,
      startedAt: '2026-11-30T09:00:00Z',
      endedAt: '2026-11-30T09:05:00+05:30',
      drills: 3,
      completed: true,
    };
    expect(parseStore('sessions', JSON.stringify(session)).records).toHaveLength(1);
    // A time that is not ISO 8601 would make R, and so coverage, NaN: the line is dropped.
    expect(
      parseStore('cards', JSON.stringify({ ...card, lastReview: 'last tuesday' })).invalidLines,
    ).toEqual([1]);
    expect(
      parseStore('sessions', JSON.stringify({ ...session, endedAt: '2026-11-30' })).invalidLines,
    ).toEqual([1]);
  });

  it('serialises with sorted keys, so the same record gives the same bytes', () => {
    expect(serialiseRecord({ b: 1, a: { d: 2, c: [{ f: 1, e: 2 }] } })).toBe(
      '{"a":{"c":[{"e":2,"f":1}],"d":2},"b":1}',
    );
  });
});
