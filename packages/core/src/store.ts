// The personal learning store (spec section 12.1): JSONL files in the OS data folder, never in
// the repository: cards.jsonl, reviews.jsonl, sessions.jsonl, coverage.jsonl. Every record carries
// schemaVersion; older records are migrated (the caller writes a backup first). Pure: parsing and
// serialising only; reading and writing files is done at the edge (the CLI).
import { z } from 'zod';
import { AgentIdSchema } from './agents.ts';

/** An ISO 8601 time with a time zone (a bad time would make every R and coverage NaN). */
const IsoTime = z.iso.datetime({ offset: true });

/** A short hex hash of one line of a region (never the line's text). */
const LineHash = z.string().regex(/^[0-9a-f]{8}$/);

/**
 * A region's memory card (FSRS, section 11). Version 2 adds the scheduling state and the
 * fingerprints of the code it was learned on, for partial forgetting (section 7.1).
 */
export const CardSchema = z.strictObject({
  schemaVersion: z.literal(2),
  regionId: z.string(),
  /** Stability in days (FSRS S). */
  stability: z.number().nonnegative(),
  /** FSRS difficulty, 1..10 (absent until the first review). */
  difficulty: z.number().min(1).max(10).optional(),
  /** ISO 8601: when the card was last reviewed, or when the prior started. */
  lastReview: IsoTime,
  reps: z.int().nonnegative(),
  lapses: z.int().nonnegative(),
  /** "prior": from authoring the region (human baseline); "review": from drills. */
  source: z.enum(['prior', 'review']),
  /** FSRS state after the last review. */
  state: z.enum(['learning', 'review', 'relearning']).optional(),
  /** ISO 8601: when the card is next due. */
  due: IsoTime.optional(),
  scheduledDays: z.number().nonnegative().optional(),
  learningSteps: z.int().nonnegative().optional(),
  /** The region's contentHash when the card was last brought up to date. */
  contentHash: z.string().optional(),
  /** One hash per non-blank line of that code, to measure how much it changed. */
  lineHashes: z.array(LineHash).optional(),
});
export type Card = z.infer<typeof CardSchema>;

export const ReviewSchema = z.strictObject({
  schemaVersion: z.literal(2),
  regionId: z.string(),
  drillType: z.enum(['spot-bug', 'call-path', 'predict-output', 'explain']),
  operator: z.string().optional(),
  correct: z.boolean(),
  usedHint: z.boolean(),
  ms: z.int().nonnegative(),
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  subjective: z.boolean(),
  /** Who graded a subjective (explain) answer: naur's AI layer, or an agent through naur mcp. */
  gradedBy: z.enum(['ai', 'agent']).optional(),
  at: IsoTime,
});
export type ReviewRecord = z.infer<typeof ReviewSchema>;

export const SessionSchema = z.strictObject({
  schemaVersion: z.literal(1),
  startedAt: IsoTime,
  endedAt: IsoTime,
  drills: z.int().nonnegative(),
  completed: z.boolean(),
});
export type SessionRecord = z.infer<typeof SessionSchema>;

export const CoverageSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(2),
  at: IsoTime,
  /**
   * The forgetting curve the numbers were computed with. Phase 9 moved from FSRS-4.5 to
   * FSRS-6, so changes over time compare only snapshots made with the same curve.
   */
  curve: z.enum(['fsrs-4.5', 'fsrs-6']),
  coverage: z.number().nullable(),
  baseline: z.number().nullable(),
  agentShare: z.number(),
  highConfidenceShare: z.number(),
  regions: z.strictObject({ agent: z.int(), mixed: z.int(), human: z.int() }),
  agents: z.array(AgentIdSchema).optional(),
});
export type CoverageSnapshot = z.infer<typeof CoverageSnapshotSchema>;

/** The stores, their file names and current schema versions. */
export const STORES = {
  cards: { file: 'cards.jsonl', version: 2, schema: CardSchema },
  reviews: { file: 'reviews.jsonl', version: 2, schema: ReviewSchema },
  sessions: { file: 'sessions.jsonl', version: 1, schema: SessionSchema },
  coverage: { file: 'coverage.jsonl', version: 2, schema: CoverageSnapshotSchema },
} as const;
export type StoreName = keyof typeof STORES;

/**
 * Migrations per store: MIGRATIONS[store][n] turns a version-n record into version n+1.
 * Cards, coverage snapshots and reviews are at version 2; sessions have no migrations yet.
 */
export type Migration = (record: Record<string, unknown>) => Record<string, unknown>;
export const MIGRATIONS: Record<StoreName, Record<number, Migration>> = {
  // Cards v1 → v2: every new field is optional, so a v1 card is a valid v2 card.
  cards: { 1: (record) => record },
  sessions: {},
  // Coverage v1 → v2: snapshots before Phase 9 used the FSRS-4.5 curve.
  coverage: { 1: (record) => ({ ...record, curve: 'fsrs-4.5' }) },
  // Reviews v1 → v2: gradedBy is new and optional.
  reviews: { 1: (record) => record },
};

/** A store file written by a newer naur (exit code 2: update naur). */
export class StoreVersionError extends Error {
  override readonly name = 'StoreVersionError';
}

export interface ParsedStore<T> {
  records: T[];
  /** 1-based lines that could not be read (invalid JSON or schema); they are dropped. */
  invalidLines: number[];
  /** True if some record was migrated: the caller should back up the file and rewrite it. */
  migrated: boolean;
}

/** Parses a JSONL store, migrating old records. Unreadable lines are reported, never fatal. */
export function parseStore<N extends StoreName>(
  name: N,
  text: string,
  migrations: Record<number, Migration> = MIGRATIONS[name],
): ParsedStore<z.infer<(typeof STORES)[N]['schema']>> {
  const { version, schema, file } = STORES[name];
  const records: z.infer<(typeof STORES)[N]['schema']>[] = [];
  const invalidLines: number[] = [];
  let migrated = false;
  text.split('\n').forEach((raw, index) => {
    if (raw.trim() === '') return;
    let value: Record<string, unknown>;
    try {
      value = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      invalidLines.push(index + 1);
      return;
    }
    let recordVersion = typeof value.schemaVersion === 'number' ? value.schemaVersion : 0;
    if (recordVersion > version) {
      throw new StoreVersionError(
        `${file} line ${index + 1} has schemaVersion ${recordVersion}, written by a newer naur. Update naur.`,
      );
    }
    while (recordVersion < version) {
      const step = migrations[recordVersion];
      if (!step) break;
      value = { ...step(value), schemaVersion: recordVersion + 1 };
      recordVersion++;
      migrated = true;
    }
    const parsed = (schema as z.ZodType).safeParse(value);
    if (parsed.success) records.push(parsed.data as z.infer<(typeof STORES)[N]['schema']>);
    else invalidLines.push(index + 1);
  });
  return { records, invalidLines, migrated };
}

/** One JSONL line with keys sorted, so the same record always gives the same bytes. */
export function serialiseRecord(record: object): string {
  const sort = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sort);
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((k) => [k, sort((value as Record<string, unknown>)[k])]),
      );
    }
    return value;
  };
  return JSON.stringify(sort(record));
}
