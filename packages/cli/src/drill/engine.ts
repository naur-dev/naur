// A drill session (spec sections 10.5, 11 and 15.2), apart from how it is shown: the ink UI
// and --plain mode drive the same engine. It times each drill, rates the answer, saves the
// review and the updated card at once (so quitting keeps them), and at the end saves the
// session and a coverage snapshot and works out the coverage change and the streak.

import type { Grade } from '@naur/ai';
import {
  type Card,
  type CoverageSnapshot,
  cardRetrievability,
  coverageOf,
  coverageSummary,
  explainRating,
  FORGETTING_CURVE,
  medianMs,
  type QueueItem,
  type Rating,
  type ReviewRecord,
  ratingFor,
  reviewCard,
  type SessionRecord,
} from '@naur/core';
import { hintFor, outcomeOf, type SessionDrill, type UserAnswer } from '@naur/drills';
import { streakDays } from '../commands/status.ts';
import type { MeasuredRegion } from '../measure/index.ts';

export interface PlannedDrill {
  region: MeasuredRegion;
  /** "due": a review; "new": the region's first drill. */
  kind: QueueItem['kind'];
  drill: SessionDrill;
  /** Fingerprints of the region's code now, kept on its card (section 7.1). */
  lineHashes: string[];
  /** The region's code as it is in the file (shown for call-path questions). */
  code: { firstLine: number; lines: string[] };
}

/** The code a drill shows: the planted bug, the function under the call, or the function. */
export function shownCode(planned: PlannedDrill): { firstLine: number; lines: string[] } {
  const d = planned.drill;
  return d.type === 'call-path' ? planned.code : d.drill.prompt;
}

export interface SessionWriter {
  card(card: Card): Promise<void>;
  review(review: ReviewRecord): Promise<void>;
  session(session: SessionRecord): Promise<void>;
  snapshot(snapshot: CoverageSnapshot): Promise<void>;
}

export interface EngineOptions {
  plan: PlannedDrill[];
  /** Every measured region, for the coverage change. */
  regions: readonly MeasuredRegion[];
  reviews: readonly ReviewRecord[];
  sessions: readonly SessionRecord[];
  snapshots: readonly CoverageSnapshot[];
  budgetMs: number;
  desiredRetention: number;
  /** The time now (moves with the real clock; NAUR_NOW fixes where it starts). */
  clock(): Date;
  writer: SessionWriter;
  /** The AI layer, when it is on for this session: explain grading, hints, "why it matters". */
  ai?: SessionAi;
}

/** What a session uses the AI layer for (spec section 17's allowed uses). */
export interface SessionAi {
  /** "Claude Code (CLI)": shown while grading. */
  label: string;
  grade(planned: PlannedDrill, text: string, signal?: AbortSignal): Promise<Grade>;
  hint(planned: PlannedDrill, structural: string, signal?: AbortSignal): Promise<string>;
  why(planned: PlannedDrill, signal?: AbortSignal): Promise<string>;
}

export interface StartInfo {
  drills: number;
  minutes: number;
  streak: number;
  due: number;
  fresh: number;
  coverage: number | null;
}

export interface Feedback {
  outcome: 'correct' | 'partial' | 'wrong';
  rating: Rating;
  ms: number;
  usedHint: boolean;
  /** When the region is next due. */
  nextDue: Date;
  card: Card;
  /** The AI's grade of an explain drill. */
  grade?: Grade;
}

export interface EndSummary {
  coverageBefore: number | null;
  coverageAfter: number | null;
  /** Change since the first snapshot today (or since the session started). */
  todayChange: number | null;
  streak: number;
  right: number;
  partial: number;
  wrong: number;
  skipped: number;
  /** Cards due within the next day after this session. */
  dueNextDay: number;
  completed: boolean;
}

/** A drill session used out of order (a bug in the caller, never the user's doing). */
export class DrillSessionError extends Error {
  override readonly name = 'DrillSessionError';
}

export const RATING_NAMES: Record<Rating, string> = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };

export class DrillSession {
  readonly #o: EngineOptions;
  readonly #startedAt: Date;
  #index = 0;
  #drillStart: number | undefined;
  #usedHint = false;
  readonly #reviewed = new Map<string, Card>();
  readonly #newReviews: ReviewRecord[] = [];
  #counts = { right: 0, partial: 0, wrong: 0, skipped: 0 };
  #finished: EndSummary | undefined;
  /** When the first drill was shown: the time budget runs from here, not from the start screen. */
  #began: number | undefined;

  constructor(options: EngineOptions) {
    this.#o = options;
    this.#startedAt = options.clock();
  }

  get total(): number {
    return this.#o.plan.length;
  }

  /** 1-based position of the current drill. */
  get position(): number {
    return Math.min(this.#index + 1, this.total);
  }

  startInfo(): StartInfo {
    const now = this.#startedAt;
    return {
      drills: this.total,
      minutes: Math.max(1, Math.round(this.#o.budgetMs / 60_000)),
      streak: streakDays(this.#o.sessions, now),
      due: this.#o.plan.filter((p) => p.kind === 'due').length,
      fresh: this.#o.plan.filter((p) => p.kind === 'new').length,
      coverage: coverageOf(this.#o.regions),
    };
  }

  timeLeftMs(): number {
    const began = this.#began ?? this.#o.clock().getTime();
    return Math.max(0, this.#o.budgetMs - (this.#o.clock().getTime() - began));
  }

  /**
   * True when the plan is done, or the time budget is used (section 11) and no drill is open:
   * a drill already on screen when time runs out is still answered.
   */
  get over(): boolean {
    if (this.#index >= this.total) return true;
    return this.#drillStart === undefined && this.timeLeftMs() === 0;
  }

  /** The drill to show now (starts its timer the first time), or undefined when over. */
  current(): PlannedDrill | undefined {
    if (this.over) return undefined;
    if (this.#drillStart === undefined) {
      this.#drillStart = this.#o.clock().getTime();
      this.#began ??= this.#drillStart;
      this.#usedHint = false;
    }
    return this.#o.plan[this.#index];
  }

  /** The structural hint for the current drill; using it lowers the rating (section 15.2). */
  hint(): string {
    const planned = this.current();
    if (!planned) return '';
    this.#usedHint = true;
    return hintFor(planned.drill);
  }

  get usedHint(): boolean {
    return this.#usedHint;
  }

  /** The open drill, or a DrillSessionError (a caller bug: the session is over). */
  #open(): PlannedDrill {
    const planned = this.current();
    if (!planned) {
      throw new DrillSessionError(
        'No drill is open: the session is over. Start a new one with naur drill.',
      );
    }
    return planned;
  }

  /** Scores an objective drill's answer, saves the review and the card, and moves on. */
  async answer(answer: UserAnswer): Promise<Feedback> {
    const planned = this.#open();
    const d = planned.drill;
    if (d.type === 'explain') {
      throw new DrillSessionError('An explain drill is answered with answerExplain.');
    }
    const now = this.#o.clock();
    const ms = Math.max(0, now.getTime() - (this.#drillStart ?? now.getTime()));
    const outcome = outcomeOf(d, answer);
    const median = medianMs([...this.#o.reviews, ...this.#newReviews], d.type);
    const rating = ratingFor({
      drillType: d.type,
      outcome,
      usedHint: this.#usedHint,
      ms,
      ...(median !== undefined ? { medianMs: median } : {}),
    });
    return this.#record(planned, now, ms, outcome, rating, {
      ...(d.type === 'spot-bug' ? { operator: d.answer.operator } : {}),
      subjective: false,
    });
  }

  /**
   * Grades an explanation with the AI layer (section 10.4) and saves it: subjective, never
   * Easy. When grading fails, nothing is saved and the drill stays open.
   */
  async answerExplain(text: string, signal?: AbortSignal): Promise<Feedback> {
    const planned = this.#open();
    if (planned.drill.type !== 'explain') {
      throw new DrillSessionError('answerExplain is only for explain drills.');
    }
    const ai = this.#o.ai;
    if (!ai) throw new DrillSessionError('Explain drills need the AI layer.');
    // The time to answer is measured before grading: the AI's own time is not the user's.
    const answered = this.#o.clock();
    const ms = Math.max(0, answered.getTime() - (this.#drillStart ?? answered.getTime()));
    const grade = await ai.grade(planned, text, signal);
    const now = this.#o.clock();
    const outcome = grade.score >= 2 ? 'correct' : grade.score === 1 ? 'partial' : 'wrong';
    const rating = explainRating(grade.score, this.#usedHint);
    const feedback = await this.#record(planned, now, ms, outcome, rating, {
      subjective: true,
      gradedBy: 'ai',
    });
    return { ...feedback, grade };
  }

  /**
   * A hint: from the AI layer when it is on (never the answer, see @naur/ai aiHint), else the
   * structural one. Either way it lowers the rating (section 15.2).
   */
  async smartHint(signal?: AbortSignal): Promise<string> {
    const planned = this.#open();
    const structural = this.hint();
    if (!this.#o.ai) return structural;
    try {
      return await this.#o.ai.hint(planned, structural, signal);
    } catch {
      return structural;
    }
  }

  /** "Why this matters" after a wrong answer (AI layer only), or undefined. */
  async whyItMatters(planned: PlannedDrill, signal?: AbortSignal): Promise<string | undefined> {
    if (!this.#o.ai || planned.drill.type !== 'spot-bug') return undefined;
    try {
      return await this.#o.ai.why(planned, signal);
    } catch {
      return undefined;
    }
  }

  /** The AI engine's name, when the AI layer is on for this session. */
  get aiLabel(): string | undefined {
    return this.#o.ai?.label;
  }

  async #record(
    planned: PlannedDrill,
    now: Date,
    ms: number,
    outcome: Feedback['outcome'],
    rating: Rating,
    extra: Pick<ReviewRecord, 'subjective'> & Partial<Pick<ReviewRecord, 'operator' | 'gradedBy'>>,
  ): Promise<Feedback> {
    const previous = this.#reviewed.get(planned.region.id) ?? planned.region.card;
    const reviewed = reviewCard(previous, planned.region.id, rating, now, {
      desiredRetention: this.#o.desiredRetention,
    });
    const card: Card = {
      ...reviewed,
      // A subjective (explain) review never moves the next objective drill: an AI grade alone
      // must not push a region's check further away (section 10.4).
      ...(extra.subjective && previous?.due ? { due: previous.due } : {}),
      contentHash: planned.region.contentHash,
      lineHashes: planned.lineHashes,
    };
    const review: ReviewRecord = {
      schemaVersion: 2,
      regionId: planned.region.id,
      drillType: planned.drill.type,
      correct: outcome === 'correct',
      usedHint: this.#usedHint,
      ms: Math.round(ms),
      rating,
      ...extra,
      at: now.toISOString(),
    };
    await this.#o.writer.card(card);
    await this.#o.writer.review(review);
    this.#reviewed.set(planned.region.id, card);
    this.#newReviews.push(review);
    if (outcome === 'correct') this.#counts.right++;
    else if (outcome === 'partial') this.#counts.partial++;
    else this.#counts.wrong++;
    this.#advance();
    return {
      outcome,
      rating,
      ms,
      usedHint: review.usedHint,
      nextDue: new Date(card.due ?? now.toISOString()),
      card,
    };
  }

  /** Skips the current drill: nothing is recorded for it. */
  skip(): void {
    if (this.over) return;
    this.#counts.skipped++;
    this.#advance();
  }

  #advance(): void {
    this.#index++;
    this.#drillStart = undefined;
    this.#usedHint = false;
  }

  get answered(): number {
    return this.#newReviews.length;
  }

  /**
   * Ends the session: saves it, and a coverage snapshot when anything was answered.
   * `finished` is false when the user quit early. Only a finished session with at least one
   * answer is completed, and only completed sessions count for the streak (section 11):
   * skipping every drill earns no streak day. Calling it again returns the same summary.
   */
  async finish(finished: boolean): Promise<EndSummary> {
    if (this.#finished) return this.#finished;
    const completed = finished && this.answered > 0;
    const now = this.#o.clock();
    const before = coverageOf(this.#o.regions);
    const updated = this.#o.regions.map((r) => {
      const card = this.#reviewed.get(r.id);
      return card ? { ...r, retrievability: cardRetrievability(card, now) } : r;
    });
    const summary = coverageSummary(updated);
    const after = summary.coverage;
    const session: SessionRecord = {
      schemaVersion: 1,
      startedAt: new Date(this.#began ?? this.#startedAt.getTime()).toISOString(),
      endedAt: now.toISOString(),
      drills: this.answered,
      completed,
    };
    await this.#o.writer.session(session);
    if (this.answered > 0) {
      // The same snapshot naur status takes, with this session's reviews in it.
      await this.#o.writer.snapshot({
        schemaVersion: 2,
        at: now.toISOString(),
        curve: FORGETTING_CURVE,
        coverage: summary.coverage,
        baseline: summary.baseline,
        agentShare: summary.agentShare,
        highConfidenceShare: summary.highConfidenceShare,
        regions: summary.counts,
        agents: [
          ...new Set(updated.filter((r) => r.state !== 'human').flatMap((r) => r.agents)),
        ].sort(),
      });
    }
    const day = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const firstToday = this.#o.snapshots
      .filter(
        (s) =>
          s.curve === FORGETTING_CURVE && s.coverage !== null && day(new Date(s.at)) === day(now),
      )
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
    const start = firstToday?.coverage ?? before;
    const horizon = now.getTime() + 86_400_000;
    let dueNextDay = 0;
    for (const r of this.#o.regions) {
      const card = this.#reviewed.get(r.id) ?? r.card;
      if (card?.due && Date.parse(card.due) <= horizon) dueNextDay++;
    }
    this.#finished = {
      coverageBefore: before,
      coverageAfter: after,
      todayChange: after === null || start === null ? null : after - start,
      streak: streakDays([...this.#o.sessions, session], now),
      ...this.#counts,
      dueNextDay,
      completed,
    };
    return this.#finished;
  }
}
