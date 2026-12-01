// The personal learning store (spec section 12.1): JSONL files in the OS data folder, never in
// the repository: cards.jsonl, reviews.jsonl, sessions.jsonl, coverage.jsonl. Every record carries
// schemaVersion; older records are migrated (the caller writes a backup first). Pure: parsing and
// serialising only; reading and writing files is done at the edge (the CLI).
import { z } from 'zod';
import { AgentIdSchema } from './agents.ts';

/** An ISO 8601 time with a time zone (a bad time would make every R and coverage NaN). */
const IsoTime = z.iso.datetime({ offset: true });

/** A region's memory card. Phase 9 fills in the FSRS fields from reviews. */
export const CardSchema = z.strictObject({
  schemaVersion: z.literal(1),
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
});
export type Card = z.infer<typeof CardSchema>;

export const ReviewSchema = z.strictObject({
  schemaVersion: z.literal(1),
  regionId: z.string(),
  drillType: z.enum(['spot-bug', 'call-path', 'predict-output', 'explain']),
  operator: z.string().optional(),
  correct: z.boolean(),
  usedHint: z.boolean(),
  ms: z.int().nonnegative(),
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  subjective: z.boolean(),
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
  schemaVersion: z.literal(1),
  at: IsoTime,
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
  cards: { file: 'cards.jsonl', version: 1, schema: CardSchema },
  reviews: { file: 'reviews.jsonl', version: 1, schema: ReviewSchema },
  sessions: { file: 'sessions.jsonl', version: 1, schema: SessionSchema },
  coverage: { file: 'coverage.jsonl', version: 1, schema: CoverageSnapshotSchema },
} as const;
export type StoreName = keyof typeof STORES;

/**
 * Migrations per store: MIGRATIONS[store][n] turns a version-n record into version n+1.
 * Version 1 is the first, so there are none yet; the mechanism is tested with a fake one.
 */
export type Migration = (record: Record<string, unknown>) => Record<string, unknown>;
export const MIGRATIONS: Record<StoreName, Record<number, Migration>> = {
  cards: {},
  reviews: {},
  sessions: {},
  coverage: {},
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
