// .naur/cache/attribution.json (spec section 6.5): git-based line labels per file, keyed by
// the file's blob SHA, so files that did not change are never blamed again. An entry is also
// tied to whether the file was dirty, and the cache records the HEAD it was built at: files
// touched by commits since then (new commits, an amend, a rebase) are blamed again even when
// their content is the same, because a commit message can add or remove a trailer.
// Manual marks are not cached; they are applied on every run, so editing marks never re-blames.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentIdSchema, type LineLabel } from '@naur/core';
import { z } from 'zod';
import type { LineOrigin } from './logs/match.ts';

export const ATTRIBUTION_CACHE_SCHEMA_VERSION = 2;
export const ATTRIBUTION_CACHE_FILE = '.naur/cache/attribution.json';

/** Where the cache is kept. Injected, so tests can watch reads and writes. */
export interface CacheStore {
  read(): Promise<string | undefined>;
  write(text: string): Promise<void>;
}

/** The cache file in a repository. */
export function fileCacheStore(root: string): CacheStore {
  const path = join(root, ATTRIBUTION_CACHE_FILE);
  return {
    async read() {
      try {
        return await readFile(path, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
      }
    },
    async write(text) {
      await mkdir(join(root, '.naur', 'cache'), { recursive: true });
      const temp = `${path}.${process.pid}.tmp`;
      await writeFile(temp, text, 'utf8');
      await rename(temp, path);
    },
  };
}

/** A run of consecutive lines with the same label. */
const RunSchema = z.strictObject({
  from: z.int().min(1),
  to: z.int().min(1),
  author: z.enum(['agent', 'human']),
  agent: AgentIdSchema.optional(),
  confidence: z.enum(['high', 'medium', 'low']),
  source: z.enum(['session-log', 'trailer', 'bot-author', 'manual', 'default']),
});

/** A run of consecutive lines last changed by the same commit (from git blame). */
const OriginRunSchema = z.strictObject({
  from: z.int().min(1),
  to: z.int().min(1),
  commit: z.string(),
  time: z.int().min(0),
});

const CacheSchema = z.strictObject({
  schemaVersion: z.literal(ATTRIBUTION_CACHE_SCHEMA_VERSION),
  /** Hash of everything besides the file that changes labels (patterns, sources). */
  fingerprint: z.string(),
  /** The HEAD commit the cache was built at (absent in a repository without commits). */
  head: z.string().optional(),
  files: z.record(
    z.string(),
    z.strictObject({
      blob: z.string(),
      dirty: z.boolean(),
      runs: z.array(RunSchema),
      origins: z.array(OriginRunSchema),
    }),
  ),
});

type Run = z.infer<typeof RunSchema>;
type OriginRun = z.infer<typeof OriginRunSchema>;

export interface CacheEntry {
  blob: string;
  /**
   * True if the labels were computed while the file had uncommitted changes. Such an entry is
   * never reused once the file is clean: committing the same content can add a trailer.
   */
  dirty: boolean;
  /** Labels from git evidence (trailers, bot authors, default). */
  labels: LineLabel[];
  /** Each line's blame commit and commit time (0 for uncommitted), for session-log matching. */
  origins: LineOrigin[];
}

export interface AttributionCache {
  fingerprint: string;
  head?: string;
  files: Map<string, CacheEntry>;
}

type LabelFields = Pick<Run, 'author' | 'agent' | 'confidence' | 'source'>;
const sameLabel = (a: LabelFields, b: LabelFields) =>
  a.author === b.author &&
  a.agent === b.agent &&
  a.confidence === b.confidence &&
  a.source === b.source;

function toRuns(labels: readonly LineLabel[]): Run[] {
  const runs: Run[] = [];
  for (const { line, ...label } of labels) {
    const last = runs.at(-1);
    if (last && last.to === line - 1 && sameLabel(last, label)) last.to = line;
    else runs.push({ from: line, to: line, ...label });
  }
  return runs;
}

function toOriginRuns(origins: readonly LineOrigin[]): OriginRun[] {
  const runs: OriginRun[] = [];
  origins.forEach((origin, i) => {
    const last = runs.at(-1);
    if (last && last.commit === origin.commit && last.time === origin.time) last.to = i + 1;
    else runs.push({ from: i + 1, to: i + 1, commit: origin.commit, time: origin.time });
  });
  return runs;
}

function fromOriginRuns(runs: readonly OriginRun[]): LineOrigin[] {
  const origins: LineOrigin[] = [];
  for (const { from, to, commit, time } of runs) {
    for (let line = from; line <= to; line++) origins.push({ commit, time });
  }
  return origins;
}

function fromRuns(runs: readonly Run[]): LineLabel[] {
  const labels: LineLabel[] = [];
  for (const { from, to, ...label } of runs) {
    for (let line = from; line <= to; line++) {
      const entry: LineLabel = {
        line,
        author: label.author,
        confidence: label.confidence,
        source: label.source,
      };
      if (label.agent) entry.agent = label.agent;
      labels.push(entry);
    }
  }
  return labels;
}

/**
 * Parses cache text. Anything unreadable (bad JSON, old schema, other fingerprint) gives an
 * empty cache: the cache is rebuilt, never trusted when in doubt.
 */
export function parseCache(text: string | undefined, fingerprint: string): AttributionCache {
  const empty: AttributionCache = { fingerprint, files: new Map() };
  if (text === undefined) return empty;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return empty;
  }
  const parsed = CacheSchema.safeParse(raw);
  if (!parsed.success || parsed.data.fingerprint !== fingerprint) return empty;
  const files = new Map<string, CacheEntry>();
  for (const [file, entry] of Object.entries(parsed.data.files)) {
    files.set(file, {
      blob: entry.blob,
      dirty: entry.dirty,
      labels: fromRuns(entry.runs),
      origins: fromOriginRuns(entry.origins),
    });
  }
  const cache: AttributionCache = { fingerprint, files };
  if (parsed.data.head !== undefined) cache.head = parsed.data.head;
  return cache;
}

/** Cache text with files sorted by path, so the same cache always gives the same bytes. */
export function stringifyCache(cache: AttributionCache): string {
  const files: Record<string, { blob: string; dirty: boolean; runs: Run[]; origins: OriginRun[] }> =
    {};
  for (const file of [...cache.files.keys()].sort()) {
    const entry = cache.files.get(file) as CacheEntry;
    files[file] = {
      blob: entry.blob,
      dirty: entry.dirty,
      runs: toRuns(entry.labels),
      origins: toOriginRuns(entry.origins),
    };
  }
  return `${JSON.stringify(
    {
      schemaVersion: ATTRIBUTION_CACHE_SCHEMA_VERSION,
      fingerprint: cache.fingerprint,
      ...(cache.head === undefined ? {} : { head: cache.head }),
      files,
    },
    null,
    2,
  )}\n`;
}
