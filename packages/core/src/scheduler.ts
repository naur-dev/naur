// Scheduling with FSRS through ts-fsrs (spec section 11): ratings from answers (section 10.5),
// reviews, retrievability, and partial forgetting when a region's code changes (section 7.1).
// ts-fsrs 5.x (the FSRS-6 model) with its default parameters. Short-term learning steps are
// off: a drill is about code, and minutes-long relearning steps would repeat it in a session.
import { createEmptyCard, type Card as FsrsCard, fsrs, type Grade, State } from 'ts-fsrs';
import { sha1 } from './hash.ts';
import { daysUntil, retrievability } from './retrievability.ts';
import type { Card, ReviewRecord } from './store.ts';

export type Rating = 1 | 2 | 3 | 4;
export type DrillType = ReviewRecord['drillType'];

/** The time a drill is assumed to take until the user has a median for its type. */
export const DEFAULT_DRILL_MS = 60_000;

export interface AnswerOutcome {
  drillType: DrillType;
  /** "partial": part of a choose-all answer right and nothing wrong. */
  outcome: 'correct' | 'partial' | 'wrong';
  usedHint: boolean;
  ms: number;
  /** The user's median time for this drill type (DEFAULT_DRILL_MS while unknown). */
  medianMs?: number;
}

/** The FSRS rating of an answer (section 10.5). */
export function ratingFor(answer: AnswerOutcome): Rating {
  if (answer.outcome === 'wrong') return 1;
  if (answer.outcome === 'partial' || answer.usedHint) return 2;
  const median = answer.medianMs ?? DEFAULT_DRILL_MS;
  if (answer.ms > 2 * median) return 2;
  if (answer.drillType !== 'explain' && answer.ms < 0.5 * median) return 4;
  return 3;
}

/** The 0–3 grade of an explain drill (section 10.4). */
export type ExplainScore = 0 | 1 | 2 | 3;

/**
 * The FSRS rating of an explain drill (sections 10.4 and 10.5): a subjective grade is never
 * Easy. 0 → Again, 1 → Hard, 2 or 3 → Good; with a hint, at most Hard.
 */
export function explainRating(score: ExplainScore, usedHint: boolean): Rating {
  if (score === 0) return 1;
  if (score === 1 || usedHint) return 2;
  return 3;
}

export interface SchedulerOptions {
  desiredRetention: number;
}

const schedulers = new Map<number, ReturnType<typeof fsrs>>();
function schedulerFor(retention: number) {
  let s = schedulers.get(retention);
  if (!s) {
    s = fsrs({ request_retention: retention, enable_short_term: false });
    schedulers.set(retention, s);
  }
  return s;
}

const STATES = {
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
} as const;
const STATE_NAMES = {
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'relearning',
} as const;

/** The ts-fsrs card for a stored card (a reset or missing card is new). */
function toFsrs(card: Card | undefined, now: Date): FsrsCard {
  if (!card || !(card.stability > 0)) return createEmptyCard(now);
  const last = new Date(card.lastReview);
  return {
    due: card.due ? new Date(card.due) : last,
    stability: card.stability,
    // A prior card (from authoring) has no difficulty yet: start in the middle.
    difficulty: card.difficulty ?? 5,
    elapsed_days: 0,
    scheduled_days: card.scheduledDays ?? 0,
    learning_steps: card.learningSteps ?? 0,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state ? STATES[card.state] : State.Review,
    last_review: last,
  };
}

/** The card after one review with `rating` at `now`. Code fingerprints are kept. */
export function reviewCard(
  previous: Card | undefined,
  regionId: string,
  rating: Rating,
  now: Date,
  options: SchedulerOptions,
): Card {
  const next = schedulerFor(options.desiredRetention).next(
    toFsrs(previous, now),
    now,
    rating as Grade,
  ).card;
  const state = next.state === State.New ? 'learning' : STATE_NAMES[next.state];
  return {
    schemaVersion: 2,
    regionId,
    stability: next.stability,
    difficulty: next.difficulty,
    lastReview: now.toISOString(),
    reps: next.reps,
    lapses: next.lapses,
    source: 'review',
    state,
    due: next.due.toISOString(),
    scheduledDays: next.scheduled_days,
    learningSteps: next.learning_steps,
    ...(previous?.contentHash !== undefined ? { contentHash: previous.contentHash } : {}),
    ...(previous?.lineHashes !== undefined ? { lineHashes: previous.lineHashes } : {}),
  };
}

/** A card's retrievability at `now` (0 for a card with no stability). */
export function cardRetrievability(card: Card, now: Date): number {
  return retrievability((now.getTime() - Date.parse(card.lastReview)) / 86_400_000, card.stability);
}

/** True when the card is due at `now` (no due date: when R is below the desired retention). */
export function isDue(card: Card, now: Date, desiredRetention: number): boolean {
  if (!(card.stability > 0)) return true;
  if (card.due) return Date.parse(card.due) <= now.getTime();
  return cardRetrievability(card, now) < desiredRetention;
}

/**
 * One short hash per non-blank line, ignoring indentation and trailing space: enough to
 * measure how much code changed, without keeping the code (the data folder holds no source).
 */
export function lineFingerprints(code: string): string[] {
  return code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .map((l) => sha1(l).slice(0, 8));
}

/** Line similarity of two fingerprint lists: 2·|common| / (|a| + |b|) (Dice, as multisets). */
export function lineSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  const counts = new Map<string, number>();
  for (const h of a) counts.set(h, (counts.get(h) ?? 0) + 1);
  let common = 0;
  for (const h of b) {
    const n = counts.get(h) ?? 0;
    if (n > 0) {
      common++;
      counts.set(h, n - 1);
    }
  }
  return (2 * common) / (a.length + b.length);
}

/** Below this similarity a changed region is new code: its card resets (section 7.1). */
export const RESET_SIMILARITY = 0.3;

/**
 * The card after its region's code changed to `contentHash` / `lineHashes` (section 7.1).
 * Retrievability is multiplied by the similarity s: the last review moves back to where the
 * curve gives s × R, and the due date moves back with it, so stability (memory strength) is
 * kept. Below s = 0.3 the card resets. A card with no fingerprints yet only records them.
 */
export function applyCodeChange(
  card: Card,
  contentHash: string,
  lineHashes: readonly string[],
  now: Date,
): Card {
  if (card.contentHash === contentHash) return card;
  const recorded = { ...card, contentHash, lineHashes: [...lineHashes] };
  if (card.lineHashes === undefined || !(card.stability > 0)) return recorded;
  const s = lineSimilarity(card.lineHashes, lineHashes);
  if (s < RESET_SIMILARITY) {
    const { difficulty: _d, state: _s, scheduledDays: _sd, learningSteps: _l, ...rest } = recorded;
    return {
      ...rest,
      stability: 0,
      reps: 0,
      lastReview: now.toISOString(),
      due: now.toISOString(),
    };
  }
  const r = cardRetrievability(card, now);
  const elapsed = Math.max(0, (now.getTime() - Date.parse(card.lastReview)) / 86_400_000);
  const shift = Math.max(0, daysUntil(s * r, card.stability) - elapsed) * 86_400_000;
  const back = (iso: string) => new Date(Date.parse(iso) - shift).toISOString();
  return {
    ...recorded,
    lastReview: back(card.lastReview),
    ...(card.due ? { due: back(card.due) } : {}),
  };
}
