// naur prepare (spec sections 11 and 14): verify spot-the-bug drills in advance for the next
// sessions. Regions are taken by debt (w × share × (1 − R)); mutants run in temporary
// worktrees under the OS temp folder, never in the user's working tree (CLAUDE.md rules 1, 2).

import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { lsFiles } from '@naur/attribution';
import type {
  CallGraph,
  LangId,
  LiteralAssertion,
  NaurConfig,
  Region,
  RegionExtractor,
  TestCommand,
} from '@naur/core';
import {
  cleanupStaleWorktrees,
  isFresh,
  type PrepareAssertion,
  type PrepareRegion,
  prepareDrills,
  type RegionOutcome,
  RunCancelledError,
  readRegionMutants,
  regionTextHash,
} from '@naur/drills';
import type { Command } from 'commander';
import { CliError } from '../errors.ts';
import { ExitCode } from '../exit-codes.ts';
import type { CliIo } from '../io.ts';
import { repoCallGraph } from '../measure/callgraph.ts';
import { gitUserEmail, measureRepo, scanFiles } from '../measure/index.ts';
import { LANGUAGES } from '../measure/languages.ts';
import { extractAll, type FileRegions } from '../measure/regions.ts';
import { readStore } from '../stores.ts';
import { type Globals, repoContext } from './context.ts';

/** The languages each runner tests. */
export const RUNNER_LANGUAGES: Record<TestCommand['runner'], readonly LangId[]> = {
  vitest: ['ts', 'js'],
  jest: ['ts', 'js'],
  pytest: ['python'],
  go: ['go'],
  cargo: ['rust'],
  maven: ['java'],
  gradle: ['java'],
  dotnet: ['csharp'],
};

/**
 * The literal assertions that call each region: a test file's assertion whose call the call
 * graph resolved to exactly that region (section 10.3), keyed by region ID. Each carries its
 * key ("<test file>:<line>") and the test file's language.
 */
export function regionLiteralAssertions(
  scanned: readonly { file: string; lang: LangId; isTest: boolean }[],
  extracted: ReadonlyMap<string, FileRegions>,
  graph: Pick<CallGraph, 'calls'>,
): Map<string, (LiteralAssertion & { key: string; lang: LangId })[]> {
  // Resolved calls by file, line and name: one pass over the graph, not one per assertion.
  const resolved = new Map<string, string>();
  for (const c of graph.calls) {
    const key = `${c.file}\0${c.line}\0${c.name}`;
    if (c.callee && !resolved.has(key)) resolved.set(key, c.callee);
  }
  const byRegion = new Map<string, (LiteralAssertion & { key: string; lang: LangId })[]>();
  for (const { file, lang, isTest } of scanned) {
    if (!isTest) continue;
    for (const a of extracted.get(file)?.assertions ?? []) {
      const callee = resolved.get(`${file}\0${a.line}\0${a.callee.name}`);
      if (!callee) continue;
      const list = byRegion.get(callee) ?? [];
      list.push({ ...a, key: `${file}:${a.line}`, lang });
      byRegion.set(callee, list);
    }
  }
  return byRegion;
}

/** What prepare records received values for: each assertion's key, test, expected value. */
export function regionAssertions(
  scanned: readonly { file: string; lang: LangId; isTest: boolean }[],
  extracted: ReadonlyMap<string, FileRegions>,
  graph: Pick<CallGraph, 'calls'>,
): Map<string, PrepareAssertion[]> {
  const out = new Map<string, PrepareAssertion[]>();
  for (const [id, list] of regionLiteralAssertions(scanned, extracted, graph)) {
    out.set(
      id,
      list.map((a) => ({ key: a.key, test: a.test, expected: a.expected, lang: a.lang })),
    );
  }
  return out;
}

/** The text of UTF-8 bytes, or undefined when they are not valid UTF-8. */
export function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** Drills per session: one a minute for the configured session length (section 11). */
export function drillsPerSession(config: NaurConfig): number {
  return Math.max(1, Math.round(config.drills.session_minutes));
}

const RUNNERS: Record<string, TestCommand['runner']> = {
  vitest: 'vitest',
  jest: 'jest',
  pytest: 'pytest',
  go: 'go',
  cargo: 'cargo',
  mvn: 'maven',
  gradle: 'gradle',
  dotnet: 'dotnet',
};

/**
 * A test command from [tests].command (section 13, rule 6: only from config or detection).
 * naur must read the runner's results, so the command has to name a supported runner; the
 * words before it (for example "pnpm" in "pnpm vitest run") are dropped.
 */
export function configuredCommand(text: string, root: string): TestCommand {
  const words = text.trim().split(/\s+/);
  const at = words.findIndex((w) => RUNNERS[w.replace(/\.(cmd|exe|bat)$/i, '')] !== undefined);
  const runner =
    at === -1 ? undefined : RUNNERS[(words[at] as string).replace(/\.(cmd|exe|bat)$/i, '')];
  if (!runner) {
    throw new CliError(
      `[tests].command "${text}" names no runner naur can read results from ` +
        `(${Object.keys(RUNNERS).join(', ')}). Set it to "auto" or name one of them.`,
    );
  }
  const rest = words.slice(at + 1);
  const argv =
    runner === 'pytest' ? ['python', '-m', 'pytest', ...rest] : [words[at] as string, ...rest];
  return { runner, cwd: root, argv };
}

interface PrepareOptions {
  sessions?: string;
  jobs?: string;
}

function positiveInt(value: string | undefined, flag: string, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1)
    throw new CliError(`${flag} ${value} is not a whole number of at least 1.`);
  return n;
}

const STATUS_TEXT: Record<RegionOutcome['status'], string> = {
  verified: 'verified',
  'no-killed': 'no bug caught by the tests',
  'baseline-failed': 'tests fail without any change',
  'no-tests': 'no related tests ran',
  'no-mutants': 'no bug can be planted',
  'no-test-command': 'no test command detected',
};

export function registerPrepareCommand(program: Command, io: CliIo): void {
  program
    .command('prepare')
    .description('generate and verify drills in advance (runs your tests in a temporary worktree)')
    .option('--sessions <n>', 'prepare drills for this many sessions', '3')
    .option('--jobs <n>', 'parallel test runs (default: half the CPU cores)')
    .action(async (options: PrepareOptions, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const sessions = positiveInt(options.sessions, '--sessions', 3);
      const jobs = positiveInt(
        options.jobs,
        '--jobs',
        Math.max(1, Math.floor(availableParallelism() / 2)),
      );
      const { git, config, now, dataDir, env } = await repoContext(io, globals);
      const root = git.root;
      const cleaned = await cleanupStaleWorktrees(git);
      if (cleaned > 0 && !globals.quiet) {
        io.stderr(`naur: removed ${cleaned} temporary worktree(s) left by an earlier run.\n`);
      }

      const [cards, userEmail] = await Promise.all([
        readStore(dataDir, 'cards'),
        gitUserEmail(git),
      ]);
      const measurement = await measureRepo({ git, config, now, cards: cards.records, userEmail });
      const wanted = sessions * drillsPerSession(config);
      const byDebt = measurement.regions
        .filter((r) => r.state !== 'human')
        .map((r) => ({ r, debt: r.weight * r.agentShare * (1 - r.retrievability) }))
        .sort((a, b) => b.debt - a.debt || (a.r.id < b.r.id ? -1 : 1))
        .map(({ r }) => r);

      // Every source and test file (from the regions cache), and the call graph, to find the
      // test assertions that call each region (predict-output decoys, section 10.2).
      const scanned = scanFiles(await lsFiles(git), config);
      const extracted = await extractAll({
        root,
        files: scanned,
        minRegionLoc: config.scan.min_region_loc,
      });
      const graph = await repoCallGraph(root, scanned, extracted);
      const assertionsOf = regionAssertions(scanned, extracted, graph);
      const extractors = new Map<LangId, Promise<RegionExtractor>>();
      // A configured command serves the languages of its runner; the others use detection.
      const configured =
        config.tests.command === 'auto' ? undefined : configuredCommand(config.tests.command, root);
      const commands = new Map<LangId, Promise<TestCommand | null>>();
      const commandFor = (lang: LangId) => {
        let found = commands.get(lang);
        if (!found) {
          found =
            configured && RUNNER_LANGUAGES[configured.runner].includes(lang)
              ? Promise.resolve(configured)
              : LANGUAGES[lang].plugin.detectTestCommand(root);
          commands.set(lang, found);
        }
        return found;
      };

      const selected: PrepareRegion[] = [];
      let alreadyPrepared = 0;
      let untested = 0;
      let notUtf8 = 0;
      const sources = new Map<string, string | undefined>();
      const sourceOf = async (file: string) => {
        if (!sources.has(file)) sources.set(file, decodeUtf8(await readFile(join(root, file))));
        return sources.get(file);
      };
      for (const measured of byDebt) {
        if (selected.length >= wanted) break;
        const region = extracted.get(measured.file)?.regions.find((r) => r.id === measured.id) as
          | Region
          | undefined;
        if (!region) continue;
        if (measured.testGap === 1) {
          // No test reaches it: only unverified drills, nothing to run (section 10.1, step 5).
          untested++;
          continue;
        }
        const source = await sourceOf(measured.file);
        if (source === undefined) {
          // Rewriting a file naur cannot decode exactly would change more than one place.
          notUtf8++;
          continue;
        }
        const cached = await readRegionMutants(root, region.id, regionTextHash(source, region));
        if (cached && isFresh(cached, now)) {
          alreadyPrepared++;
          continue;
        }
        let extractor = extractors.get(measured.lang);
        if (!extractor) {
          extractor = LANGUAGES[measured.lang].createExtractor();
          extractors.set(measured.lang, extractor);
        }
        selected.push({
          region,
          file: measured.file,
          source,
          plugin: LANGUAGES[measured.lang].plugin,
          extractor: await extractor,
          command: await commandFor(measured.lang),
          assertions: assertionsOf.get(region.id) ?? [],
        });
      }

      const say = (text: string) => {
        if (!globals.json && !globals.quiet) io.stdout(text);
      };
      say(`naur prepare  ${selected.length} region(s), ${jobs} job(s)\n\n`);
      // Ctrl+C stops the test runs and removes every worktree before naur exits.
      const controller = new AbortController();
      const stop = () => controller.abort();
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      let outcomes: RegionOutcome[];
      try {
        outcomes = await prepareDrills({
          git,
          regions: selected,
          jobs,
          timeoutMs: config.tests.timeout_seconds * 1000,
          now,
          env,
          relatedOnly: config.tests.related_only,
          signal: controller.signal,
          onRegion: (o) =>
            say(
              `  ${o.status === 'verified' ? '✓' : '·'} ${o.file}  ${o.qualifiedName}  ` +
                `${STATUS_TEXT[o.status]}${o.killed + o.survived + o.rejected > 0 ? ` (killed ${o.killed}, survived ${o.survived}, rejected ${o.rejected})` : ''}\n`,
            ),
        });
      } catch (error) {
        if (error instanceof RunCancelledError || controller.signal.aborted) {
          throw new CliError(
            'Stopped. Temporary worktrees were removed.',
            ExitCode.UnexpectedError,
          );
        }
        throw error;
      } finally {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
      }
      const verified = outcomes.filter((o) => o.status === 'verified').length;
      const summary = {
        verified,
        regions: outcomes.length,
        alreadyPrepared,
        untested,
        notUtf8,
        outcomes,
      };
      if (globals.json) {
        io.stdout(`${JSON.stringify(summary, null, 2)}\n`);
        return;
      }
      say(
        `\n  ${verified} of ${outcomes.length} region(s) now have verified drills` +
          `${alreadyPrepared > 0 ? `; ${alreadyPrepared} were already prepared` : ''}` +
          `${untested > 0 ? `; ${untested} have no tests (unverified drills only)` : ''}` +
          `${notUtf8 > 0 ? `; ${notUtf8} are in files that are not UTF-8 and were skipped` : ''}.\n`,
      );
    });
}
