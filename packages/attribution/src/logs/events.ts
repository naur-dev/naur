// Collects agent write events for a repository (spec section 6.3, step 1), reduced to
// fingerprints. Parsed logs are cached in .naur/cache/session-events.json, keyed by each log's
// path and a stamp of its size and modification time (and its -wal file's, for SQLite stores
// in WAL mode, where new rows land), so unchanged logs are never parsed again. The cache holds
// only hashes, never code.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type AgentAdapter, AgentIdSchema, type LogWarning } from '@naur/core';
import { z } from 'zod';
import type { CacheStore } from '../cache.ts';
import { eventFingerprints, FINGERPRINT_ALGORITHM_VERSION } from './fingerprint.ts';
import { pathSuffixes, type SessionEvent } from './match.ts';
import { relativeToRoot } from './paths.ts';

/** Write events per repo-relative file. */
export type SessionEventIndex = Map<string, SessionEvent[]>;

export const SESSION_EVENTS_CACHE_SCHEMA_VERSION = 2;
export const SESSION_EVENTS_CACHE_FILE = '.naur/cache/session-events.json';

const CachedEventSchema = z.strictObject({
  agent: AgentIdSchema,
  file: z.string(),
  time: z.number(),
  fingerprints: z.array(z.string()),
});

const CacheSchema = z.strictObject({
  schemaVersion: z.literal(SESSION_EVENTS_CACHE_SCHEMA_VERSION),
  /** FINGERPRINT_ALGORITHM_VERSION the logs were parsed with; other versions are re-parsed. */
  algorithm: z.number(),
  root: z.string(),
  logs: z.record(
    z.string(),
    z.strictObject({ stamp: z.string(), events: z.array(CachedEventSchema) }),
  ),
});

type CachedLog = z.infer<typeof CacheSchema>['logs'][string];

/** The session-events cache file in a repository. */
export function sessionEventsCacheStore(root: string): CacheStore {
  const path = join(root, SESSION_EVENTS_CACHE_FILE);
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

export interface CollectOptions {
  repoRoot: string;
  adapters: readonly AgentAdapter[];
  onWarning?: (warning: LogWarning) => void;
  /** Default: no cache. Use sessionEventsCacheStore(root). */
  cache?: CacheStore;
}

function parseCacheText(text: string | undefined, root: string): Map<string, CachedLog> {
  if (text === undefined) return new Map();
  try {
    const parsed = CacheSchema.safeParse(JSON.parse(text));
    const current =
      parsed.success &&
      parsed.data.root === root &&
      parsed.data.algorithm === FINGERPRINT_ALGORITHM_VERSION;
    if (current) return new Map(Object.entries(parsed.data.logs));
  } catch {
    // unreadable: rebuilt below
  }
  return new Map();
}

/**
 * A log's size and modification time, plus its SQLite -wal file's when there is one: new rows of
 * a store in WAL mode change only the -wal file until SQLite checkpoints. Undefined if the log
 * cannot be read.
 */
async function logStamp(log: string): Promise<string | undefined> {
  let main: { size: number; mtimeMs: number };
  try {
    main = await stat(log);
  } catch {
    return undefined;
  }
  let wal = '';
  try {
    const info = await stat(`${log}-wal`);
    wal = `:${info.size}:${info.mtimeMs}`;
  } catch {
    // no WAL file
  }
  return `${main.size}:${main.mtimeMs}${wal}`;
}

/** Write events of every agent log that belongs to the repository, by repo-relative file. */
export async function collectSessionEvents(options: CollectOptions): Promise<SessionEventIndex> {
  const { repoRoot, adapters } = options;
  const onWarning = options.onWarning ?? (() => {});
  // The cache only saves time: if it cannot be read or written, warn and carry on without it.
  let cachedText: string | undefined;
  if (options.cache) {
    try {
      cachedText = await options.cache.read();
    } catch (error) {
      onWarning({
        file: SESSION_EVENTS_CACHE_FILE,
        message: `Could not read the cache: ${String(error)}`,
      });
    }
  }
  const cached = parseCacheText(cachedText, repoRoot);
  const current = new Map<string, CachedLog>();
  let changed = false;

  for (const adapter of adapters) {
    for (const log of await adapter.locate(repoRoot)) {
      const stamp = await logStamp(log);
      if (stamp === undefined) continue;
      const hit = cached.get(log);
      if (hit && hit.stamp === stamp) {
        current.set(log, hit);
        continue;
      }
      changed = true;
      const events: CachedLog['events'] = [];
      for await (const event of adapter.parse(log, onWarning, { repoRoot })) {
        const file = relativeToRoot(event.file, repoRoot);
        const time = Date.parse(event.timestamp);
        if (!file || Number.isNaN(time)) continue;
        events.push({
          agent: event.agent,
          file,
          time,
          fingerprints: [...eventFingerprints(event)].sort(),
        });
      }
      current.set(log, { stamp, events });
    }
  }

  if (options.cache && (changed || current.size !== cached.size)) {
    const logs = Object.fromEntries([...current].sort(([a], [b]) => (a < b ? -1 : 1)));
    const text = JSON.stringify(
      {
        schemaVersion: SESSION_EVENTS_CACHE_SCHEMA_VERSION,
        algorithm: FINGERPRINT_ALGORITHM_VERSION,
        root: repoRoot,
        logs,
      },
      null,
      2,
    );
    try {
      await options.cache.write(`${text}\n`);
    } catch (error) {
      onWarning({
        file: SESSION_EVENTS_CACHE_FILE,
        message: `Could not write the cache: ${String(error)}`,
      });
    }
  }

  const index: SessionEventIndex = new Map();
  for (const log of current.values()) {
    for (const event of log.events) {
      const list = index.get(event.file) ?? [];
      list.push({
        agent: event.agent,
        time: event.time,
        fingerprints: new Set(event.fingerprints),
        ...(event.fingerprints.some((p) => p.startsWith('cursor-murmur3:'))
          ? { hashedLines: true, hashPaths: pathSuffixes(event.file) }
          : {}),
      });
      index.set(event.file, list);
    }
  }
  return index;
}
