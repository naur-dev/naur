// naur prepare (spec sections 10.1 and 11): verify mutants for regions ahead of time. Jobs run
// in parallel, each with its own temporary worktree. For each region: run its related tests
// on the unmutated code (the baseline), then try mutants until enough are killed. Results go
// to the mutant cache as operator IDs and locations only.
import type { GitRunner } from '@naur/attribution';
import type {
  LangId,
  LanguagePlugin,
  LiteralValue,
  Region,
  RegionExtractor,
  TestCommand,
} from '@naur/core';
import {
  type MutantRecord,
  type RegionMutants,
  regionTextHash,
  writeRegionMutants,
} from './cache.ts';
import { applyMutation, findMutations, type Mutation } from './mutate/engine.ts';
import { receivedFromMessage } from './predict-output.ts';
import { classify, type RunOutcome, TestSession } from './runner/verify.ts';

export interface PrepareRegion {
  region: Region;
  file: string;
  source: string;
  plugin: LanguagePlugin;
  extractor: RegionExtractor;
  /** How this region's language runs its tests (null: no test command detected). */
  command: TestCommand | null;
  /** Literal assertions in tests that call this region (section 10.2). */
  assertions?: readonly PrepareAssertion[];
}

export interface PrepareAssertion {
  /** "<test file>:<line>". */
  key: string;
  /** The test's name as its runner reports it (the end of a failing test's name). */
  test: string;
  expected: LiteralValue;
  lang: LangId;
}

export type RegionStatus =
  | 'verified' // at least one killed mutant
  | 'no-killed' // tests ran, but every mutant survived or was rejected
  | 'baseline-failed' // the tests fail without any mutant: nothing can be verified
  | 'no-tests' // the related tests ran no test
  | 'no-mutants' // no operator applies
  | 'no-test-command'; // no runner detected for the language

export interface RegionOutcome {
  regionId: string;
  file: string;
  qualifiedName: string;
  status: RegionStatus;
  killed: number;
  rejected: number;
  survived: number;
}

export interface PrepareOptions {
  git: GitRunner;
  regions: readonly PrepareRegion[];
  /** Parallel jobs, each with its own worktree. */
  jobs: number;
  timeoutMs: number;
  /** Stop trying mutants for a region after this many were killed (default 3)... */
  killedPerRegion?: number;
  /** ...or after this many were tried (default 8). */
  triesPerRegion?: number;
  env?: NodeJS.ProcessEnv;
  now: Date;
  /** [tests].related_only: run only related tests when the runner can (default true). */
  relatedOnly?: boolean;
  /** Stops the work: running tests are killed and every worktree is removed. */
  signal?: AbortSignal;
  onRegion?: (outcome: RegionOutcome) => void;
}

/** Mutants in an order that tries every difficulty early: easy, medium, hard, easy, ... */
export function tryOrder(mutations: readonly Mutation[]): Mutation[] {
  const by = { easy: [] as Mutation[], medium: [] as Mutation[], hard: [] as Mutation[] };
  for (const m of mutations) by[m.difficulty].push(m);
  const out: Mutation[] = [];
  while (out.length < mutations.length) {
    for (const d of ['easy', 'medium', 'hard'] as const) {
      const next = by[d].shift();
      if (next) out.push(next);
    }
  }
  return out;
}

/** Test names with a status, sorted, so the cache is the same bytes for the same results. */
const namesWith = (o: RunOutcome, status: 'passed' | 'failed') =>
  [...new Set(o.results.filter((r) => r.status === status).map((r) => r.name))].sort();

/** True if a runner's test name is the test called `test` ("… > raises", "pkg.T.Raises"). */
export function isTestNamed(resultName: string, test: string): boolean {
  if (test === '' || !resultName.endsWith(test)) return false;
  const before = resultName.slice(0, resultName.length - test.length);
  return before === '' || /(\s>\s|\.|::|\/|#)$/.test(before);
}

/**
 * What each assertion's call returned under a killed mutant, from the failing test's message
 * (vitest, jest and pytest print it). Keys are sorted, so the cache bytes are stable.
 */
export function receivedValues(
  run: RunOutcome,
  assertions: readonly PrepareAssertion[],
): { received?: Record<string, string> } {
  const received: Record<string, string> = {};
  for (const a of [...assertions].sort((x, y) => (x.key < y.key ? -1 : 1))) {
    for (const result of run.results) {
      if (result.status !== 'failed' || !result.message || !isTestNamed(result.name, a.test))
        continue;
      const value = receivedFromMessage(result.message, a.expected, a.lang);
      if (value !== undefined) {
        received[a.key] = JSON.stringify(value);
        break;
      }
    }
  }
  return Object.keys(received).length > 0 ? { received } : {};
}

async function prepareRegion(
  session: TestSession,
  item: PrepareRegion,
  options: PrepareOptions,
  baselines: Map<string, RunOutcome>,
): Promise<RegionOutcome> {
  const { region, file, source } = item;
  const outcome: RegionOutcome = {
    regionId: region.id,
    file,
    qualifiedName: region.qualifiedName,
    status: 'no-mutants',
    killed: 0,
    rejected: 0,
    survived: 0,
  };
  const mutations = findMutations(item);
  if (mutations.length === 0) return outcome;

  let baseline = baselines.get(file);
  if (!baseline) {
    baseline = await session.run([file]);
    baselines.set(file, baseline);
  }
  const baselineVerdict = classify(baseline);
  const entry: RegionMutants = {
    schemaVersion: 1,
    regionId: region.id,
    file,
    textHash: regionTextHash(source, region),
    baseline:
      baselineVerdict === 'survived'
        ? 'passed'
        : baselineVerdict === 'no-tests'
          ? 'no-tests'
          : 'failed',
    passingTests: namesWith(baseline, 'passed'),
    mutants: [],
    verifiedAt: options.now.toISOString(),
  };
  if (entry.baseline !== 'passed') {
    outcome.status = entry.baseline === 'no-tests' ? 'no-tests' : 'baseline-failed';
    await writeRegionMutants(options.git.root, entry);
    return outcome;
  }

  const killedWanted = options.killedPerRegion ?? 3;
  const tries = options.triesPerRegion ?? 8;
  for (const mutation of tryOrder(mutations).slice(0, tries)) {
    if (options.signal?.aborted) break;
    const run = await session.runMutant(file, applyMutation(source, mutation), [file]);
    const verdict = classify(run);
    const status: MutantRecord['status'] = verdict === 'no-tests' ? 'survived' : verdict;
    entry.mutants.push({
      id: mutation.id,
      status,
      failingTests: status === 'killed' ? namesWith(run, 'failed') : [],
      ...(status === 'killed' ? receivedValues(run, item.assertions ?? []) : {}),
    });
    outcome[status]++;
    if (outcome.killed >= killedWanted) break;
  }
  outcome.status = outcome.killed > 0 ? 'verified' : 'no-killed';
  await writeRegionMutants(options.git.root, entry);
  return outcome;
}

/**
 * Verifies mutants for the given regions with `jobs` parallel worktrees. Regions of one file
 * stay in one job, so that file's baseline runs once. Every worktree is removed, even when a
 * run fails.
 */
export async function prepareDrills(options: PrepareOptions): Promise<RegionOutcome[]> {
  const results: RegionOutcome[] = [];
  const runnable: PrepareRegion[] = [];
  for (const item of options.regions) {
    if (item.command) runnable.push(item);
    else {
      const outcome: RegionOutcome = {
        regionId: item.region.id,
        file: item.file,
        qualifiedName: item.region.qualifiedName,
        status: 'no-test-command',
        killed: 0,
        rejected: 0,
        survived: 0,
      };
      results.push(outcome);
      options.onRegion?.(outcome);
    }
  }

  // One queue entry per (test command, file): a job takes a whole file.
  const groups = new Map<string, PrepareRegion[]>();
  for (const item of runnable) {
    const key = `${item.command?.runner}\0${item.command?.cwd}\0${item.file}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const queue = [...groups.values()];
  const worker = async () => {
    const sessions = new Map<string, TestSession>();
    const baselines = new Map<string, RunOutcome>();
    let failure: unknown;
    try {
      for (let group = queue.shift(); group && !options.signal?.aborted; group = queue.shift()) {
        const command = group[0]?.command as TestCommand;
        const key = `${command.runner}\0${command.cwd}`;
        let session = sessions.get(key);
        if (!session) {
          session = await TestSession.open({
            git: options.git,
            command,
            timeoutMs: options.timeoutMs,
            ...(options.env ? { env: options.env } : {}),
            ...(options.relatedOnly === undefined ? {} : { relatedOnly: options.relatedOnly }),
            ...(options.signal ? { signal: options.signal } : {}),
          });
          sessions.set(key, session);
        }
        for (const item of group) {
          const outcome = await prepareRegion(session, item, options, baselines);
          results.push(outcome);
          options.onRegion?.(outcome);
        }
      }
    } catch (error) {
      failure = error;
    }
    // Close every session, even if the work or one close failed (a locked file on Windows).
    const closed = await Promise.allSettled([...sessions.values()].map((s) => s.close()));
    const closeFailure = closed.find((c): c is PromiseRejectedResult => c.status === 'rejected');
    // The work's own error matters most; a failed close is reported only if the work succeeded.
    if (failure !== undefined) throw failure;
    if (closeFailure) throw closeFailure.reason;
  };
  // Every worker finishes (and cleans up) before an error is reported.
  const settled = await Promise.allSettled(
    Array.from({ length: Math.max(1, Math.min(options.jobs, queue.length)) }, worker),
  );
  const error = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
  if (error) throw error.reason;
  return results.sort((a, b) =>
    a.file === b.file ? (a.regionId < b.regionId ? -1 : 1) : a.file < b.file ? -1 : 1,
  );
}
