// Line attribution for a whole repository, with the blob-keyed cache (spec sections 6.3–6.5).
import { readFile, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { type AttributionSource, type LineLabel, sha1, splitLines } from '@naur/core';
import {
  ATTRIBUTION_CACHE_SCHEMA_VERSION,
  type AttributionCache,
  type CacheStore,
  parseCache,
  stringifyCache,
} from './cache.ts';
import { type BlameLine, blameFile, isUncommitted, UNCOMMITTED } from './git/blame.ts';
import { readCommits } from './git/log.ts';
import {
  headCommit,
  listTree,
  lsFiles,
  pathsTouchedBetween,
  type TreeListing,
  workingBlobs,
  workingTreeStatus,
} from './git/repo.ts';
import type { GitRunner } from './git/run.ts';
import { applyMarks, labelFromBlame, labelUncommitted } from './label.ts';
import { splitText as splitTextLines } from './logs/diff.ts';
import type { SessionEventIndex } from './logs/events.ts';
import { type LineOrigin, matchLines, type SessionEvent } from './logs/match.ts';
import type { Mark } from './marks.ts';
import {
  type AgentPatterns,
  agentForCommit,
  type CommitAgent,
  loadAgentPatterns,
} from './trailers.ts';

export interface AttributeOptions {
  /** A runner rooted at the repository's top level (see openRepository). */
  git: GitRunner;
  /**
   * Repo-relative POSIX paths to label. Default: every tracked and untracked file.
   * naur's own files (.naur/**) and submodules are skipped.
   */
  files?: readonly string[];
  marks?: readonly Mark[];
  /** Default: the bundled data/agents.json. */
  patterns?: AgentPatterns;
  /** Evidence to use (config [attribution].sources). Default: all. */
  sources?: readonly AttributionSource[];
  /** Default: no cache. Use fileCacheStore(root) for .naur/cache/attribution.json. */
  cache?: CacheStore;
  /** Agent write events (collectSessionEvents). Without them, no session-log evidence. */
  sessionEvents?: SessionEventIndex;
  /** How much later than a line's commit an event may be (config match_tolerance_minutes). */
  toleranceMinutes?: number;
}

/** How many git blame processes run at once: one per CPU core, between 4 and 16. */
const BLAME_CONCURRENCY = Math.min(16, Math.max(4, availableParallelism()));

/** Runs `task` for every item, at most `limit` at a time. */
export async function forEachLimit<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export interface AttributeResult {
  /** Line labels per file, sorted by path; one label per line. */
  files: Map<string, LineLabel[]>;
  /** Each line's blame commit and commit time (0 for uncommitted), per file. */
  origins: Map<string, LineOrigin[]>;
  /** How many files came from the cache and how many were blamed or read. */
  stats: { cached: number; computed: number };
}

const ALL_SOURCES: readonly AttributionSource[] = [
  'manual',
  'session-logs',
  'trailers',
  'bot-authors',
];

const EMPTY_TREE: TreeListing = { blobs: new Map(), gitlinks: new Set() };

/**
 * Looks up a file's events. On Windows and macOS, whose file systems ignore case, an agent may
 * have written "Src/App.ts" for the tracked "src/App.ts": events are then found case-insensitively.
 */
export function eventLookup(
  index: SessionEventIndex | undefined,
  platform: NodeJS.Platform = process.platform,
): (file: string) => SessionEvent[] | undefined {
  if (!index) return () => undefined;
  if (platform !== 'win32' && platform !== 'darwin') return (file) => index.get(file);
  const folded = new Map<string, SessionEvent[]>();
  for (const [file, events] of index) {
    const key = file.toLowerCase();
    folded.set(key, [...(folded.get(key) ?? []), ...events]);
  }
  return (file) => folded.get(file.toLowerCase());
}

/** Number of lines git counts in a text (a final newline does not start a line). */
function lineCount(text: string): number {
  if (text === '') return 0;
  const lines = splitLines(text);
  return lines.at(-1) === '' ? lines.length - 1 : lines.length;
}

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * Labels every line of the given files. Git-based labels are cached by blob SHA (the HEAD blob
 * for clean files, the working-tree blob for changed ones); a second run on an unchanged
 * repository only lists the tree and status and reads the rest from the cache.
 */
export async function attributeFiles(options: AttributeOptions): Promise<AttributeResult> {
  const { git } = options;
  const sources = options.sources ?? ALL_SOURCES;
  const patterns = options.patterns ?? loadAgentPatterns();
  const enabled = {
    trailers: sources.includes('trailers'),
    botAuthors: sources.includes('bot-authors'),
  };
  const fingerprint = sha1(
    JSON.stringify({
      schema: ATTRIBUTION_CACHE_SCHEMA_VERSION,
      patterns: patterns.fingerprint,
      enabled,
    }),
  );

  const listed = options.files ?? (await lsFiles(git));
  const head = await headCommit(git);
  const [tree, status] = await Promise.all([
    head ? listTree(git, head) : EMPTY_TREE,
    workingTreeStatus(git),
  ]);

  // A file is tracked if HEAD has it and it was not deleted from the index or working tree.
  // A file removed from the index but still on disk (`git rm --cached`) is untracked.
  const tracked = (f: string) => tree.blobs.has(f) && !status.deleted.has(f);
  const dirty = (f: string) => status.changed.has(f);
  const candidates = [...new Set(listed)]
    .filter((f) => !f.startsWith('.naur/') && !tree.gitlinks.has(f))
    .filter((f) => tracked(f) || dirty(f))
    .sort();
  // Changed paths may be folders (a new submodule) or gone; keep regular files only.
  const present: string[] = [];
  for (const f of candidates) {
    if (!dirty(f) || (await isRegularFile(join(git.root, f)))) present.push(f);
  }
  const presentSet = new Set(present);
  const working = await workingBlobs(git, present.filter(dirty));
  const blobOf = (file: string) => working.get(file) ?? (tree.blobs.get(file) as string);

  const cache: AttributionCache = options.cache
    ? parseCache(await options.cache.read(), fingerprint)
    : { fingerprint, files: new Map() };
  // History since the cache was built: files touched by commits that were added, amended or
  // rebased away must be blamed again, even if their content is the same.
  let touched: Set<string> | undefined = new Set();
  if (cache.head !== head) {
    touched = cache.head && head ? await pathsTouchedBetween(git, cache.head, head) : undefined;
  }
  const isFresh = (f: string) => {
    const entry = cache.files.get(f);
    return (
      entry !== undefined &&
      touched !== undefined &&
      !touched.has(f) &&
      entry.blob === blobOf(f) &&
      entry.dirty === dirty(f)
    );
  };

  const stale = present.filter((f) => !isFresh(f));
  const blamed = new Map<string, BlameLine[]>();
  const untracked = new Map<string, number>();
  // Blame several files at once: each git blame is its own process (spec section 21.2 budgets).
  await forEachLimit(stale, BLAME_CONCURRENCY, async (file) => {
    const renamedFrom = status.renames.get(file);
    if (tracked(file)) {
      blamed.set(file, await blameFile(git, file));
    } else if (renamedFrom !== undefined && tree.blobs.has(renamedFrom)) {
      blamed.set(file, await blameFile(git, file, renamedFrom));
    } else {
      untracked.set(file, lineCount(await readFile(join(git.root, file), 'utf8')));
    }
  });

  const commitShas = new Set<string>();
  for (const lines of blamed.values()) {
    for (const line of lines) if (!isUncommitted(line.commit)) commitShas.add(line.commit);
  }
  const commits =
    enabled.trailers || enabled.botAuthors
      ? await readCommits(git, [...commitShas].sort())
      : new Map();
  const agentByCommit = new Map<string, CommitAgent | undefined>();
  const agentOf = (sha: string) => {
    if (!agentByCommit.has(sha)) {
      const commit = commits.get(sha);
      agentByCommit.set(sha, commit ? agentForCommit(patterns, commit, enabled) : undefined);
    }
    return agentByCommit.get(sha);
  };

  for (const file of stale) {
    const blame = blamed.get(file);
    const labels = blame
      ? labelFromBlame(blame, agentOf)
      : labelUncommitted(untracked.get(file) ?? 0);
    const origins: LineOrigin[] = blame
      ? blame.map((b) => ({
          commit: b.commit,
          time: isUncommitted(b.commit) ? 0 : b.committerTime,
        }))
      : labels.map(() => ({ commit: UNCOMMITTED, time: 0 }));
    cache.files.set(file, { blob: blobOf(file), dirty: dirty(file), labels, origins });
  }

  // Keep an entry only if it was just checked, or if its file still exists and no commit
  // since the cached HEAD touched it (the new HEAD is recorded below, so a touched entry
  // could not be recognised as stale later). This also stops the cache growing forever.
  let pruned = 0;
  for (const file of [...cache.files.keys()]) {
    const exists = (tracked(file) || dirty(file)) && !tree.gitlinks.has(file);
    const keep = presentSet.has(file) || (exists && touched !== undefined && !touched.has(file));
    if (!keep) {
      cache.files.delete(file);
      pruned++;
    }
  }
  const headChanged = cache.head !== head;
  if (head === undefined) delete cache.head;
  else cache.head = head;
  if (options.cache && (stale.length > 0 || pruned > 0 || headChanged)) {
    await options.cache.write(stringifyCache(cache));
  }

  // Session logs (priority 2 and 3): a line an agent event explains is the agent's, with high
  // confidence, whatever git says. Marks (priority 1) are applied last and win over everything.
  const sessionEvents = sources.includes('session-logs') ? options.sessionEvents : undefined;
  const marks = sources.includes('manual') ? (options.marks ?? []) : [];
  const eventsFor = eventLookup(sessionEvents);
  const result = new Map<string, LineLabel[]>();
  for (const file of present) {
    const entry = cache.files.get(file);
    let labels = entry?.labels ?? [];
    const events = eventsFor(file);
    if (entry && events && events.length > 0) {
      const text = await readFile(join(git.root, file), 'utf8');
      const lines = splitTextLines(text);
      const matched = matchLines(lines, entry.origins, events, {
        file,
        ...(options.toleranceMinutes === undefined
          ? {}
          : { toleranceMinutes: options.toleranceMinutes }),
      });
      // Commits whose work the logs explain in this file: some of their lines matched.
      const loggedCommits = new Set([...matched.keys()].map((i) => entry.origins[i]?.commit));
      labels = labels.map((label) => {
        const agent = matched.get(label.line - 1);
        if (agent) {
          return {
            line: label.line,
            author: 'agent',
            agent,
            confidence: 'high',
            source: 'session-log',
          };
        }
        // Step 7: in a commit the logs explain, a line with a trailer or bot label that no
        // agent event explains was written or changed by a person before committing.
        const trailered = label.source === 'trailer' || label.source === 'bot-author';
        const commit = entry.origins[label.line - 1]?.commit;
        if (trailered && loggedCommits.has(commit) && (lines[label.line - 1] ?? '').trim() !== '') {
          return { line: label.line, author: 'human', confidence: 'medium', source: 'session-log' };
        }
        return label;
      });
    }
    result.set(file, applyMarks(file, labels, marks));
  }
  const origins = new Map(present.map((file) => [file, cache.files.get(file)?.origins ?? []]));
  return {
    files: result,
    origins,
    stats: { cached: present.length - stale.length, computed: stale.length },
  };
}
