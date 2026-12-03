// naur drill (spec sections 11, 14 and 15.2): a short session of drills on the code you
// understand least. Due cards first, then new agent-written regions; spot the bug by default
// with call-path and predict-output mixed in. While it runs, the drill lock tells agents not
// to help (section 10.6). Reviews and cards are saved as each drill is answered.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Writable } from 'node:stream';
import { lsFiles } from '@naur/attribution';
import {
  buildQueue,
  type Card,
  type LangId,
  lineFingerprints,
  dataDir as naurDataDir,
  newCardsToday,
  type QueueItem,
  type Region,
  type RegionExtractor,
} from '@naur/core';
import {
  type CallPathRegion,
  drillsForRegion,
  readRegionMutants,
  regionTextHash,
} from '@naur/drills';
import type { Command } from 'commander';
import { currentPlatform } from '../config.ts';
import { startBackgroundPrepare } from '../drill/background.ts';
import { DrillSession, type EndSummary, type PlannedDrill } from '../drill/engine.ts';
import { acquireDrillLock } from '../drill/lock.ts';
import { runPlain } from '../drill/plain.ts';
import { planSession } from '../drill/plan.ts';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { repoCallGraph } from '../measure/callgraph.ts';
import { gitUserEmail, type MeasuredRegion, measureRepo, scanFiles } from '../measure/index.ts';
import { LANGUAGES } from '../measure/languages.ts';
import { extractAll } from '../measure/regions.ts';
import { appendRecord, readStore } from '../stores.ts';
import { type Globals, repoContext } from './context.ts';
import { decodeUtf8, regionLiteralAssertions } from './prepare.ts';

const TYPES = ['spot-bug', 'call-path', 'predict-output'] as const;
type Type = (typeof TYPES)[number];

interface DrillOptions {
  minutes?: string;
  type?: string;
  region?: string;
  plain?: boolean;
}

function minutesFrom(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 120)
    throw new CliError(`--minutes ${value} is not a number of minutes from 1 to 120.`);
  return n;
}

export function registerDrillCommand(program: Command, io: CliIo): void {
  program
    .command('drill')
    .description('a short session of drills on the code you understand least')
    .option('--minutes <n>', 'session length in minutes (default: [drills].session_minutes)')
    .option('--type <type>', `only one drill type: ${TYPES.join(', ')}`)
    .option('--region <id>', 'drill one region (its ID from naur status --json)')
    .option('--plain', 'plain text for screen readers: typed answers, nothing redrawn')
    .action(async (options: DrillOptions, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      if (options.type !== undefined && !TYPES.includes(options.type as Type)) {
        throw new CliError(`--type ${options.type} is not one of ${TYPES.join(', ')}.`);
      }
      const only = options.type as Type | undefined;
      const plain = options.plain === true;
      if (!plain && !io.terminal) {
        throw new CliError(
          'naur drill needs a terminal. Run it in your own terminal, or use --plain for typed answers.',
        );
      }
      const { git, config, now, dataDir, env } = await repoContext(io, globals);
      const root = git.root;
      const minutes = minutesFrom(options.minutes, config.drills.session_minutes);
      const lock = await acquireDrillLock(naurDataDir({ ...currentPlatform(), env }), now);
      const say = (text: string) => {
        if (!globals.quiet) io.stderr(text);
      };
      try {
        const [cards, reviews, sessions, snapshots, userEmail] = await Promise.all([
          readStore(dataDir, 'cards'),
          readStore(dataDir, 'reviews'),
          readStore(dataDir, 'sessions'),
          readStore(dataDir, 'coverage'),
          gitUserEmail(git),
        ]);
        const measurement = await measureRepo({
          git,
          config,
          now,
          cards: cards.records,
          userEmail,
        });
        const regions = measurement.regions;
        const byId = new Map(regions.map((r) => [r.id, r]));

        let queue: QueueItem[];
        if (options.region !== undefined) {
          const wanted = regions.filter(
            (r) => r.id === options.region || r.id.startsWith(options.region as string),
          );
          if (wanted.length !== 1) {
            throw new CliError(
              wanted.length === 0
                ? `No region with ID ${options.region}. IDs are in naur status --json.`
                : `${options.region} matches ${wanted.length} regions: give more of the ID.`,
            );
          }
          const r = wanted[0] as MeasuredRegion;
          queue = [{ regionId: r.id, kind: r.card ? 'due' : 'new', priority: 1 }];
        } else {
          const effective = new Map<string, Card>();
          for (const r of regions) if (r.card) effective.set(r.id, r.card);
          queue = buildQueue(regions, effective, {
            now,
            desiredRetention: config.scheduler.desired_retention,
            newPerDay: config.drills.new_per_day,
            newToday: newCardsToday(reviews.records, now),
          });
        }

        // The repository's regions, call graph and test assertions (from the caches).
        const scanned = scanFiles(await lsFiles(git), config);
        const extracted = await extractAll({
          root,
          files: scanned,
          minRegionLoc: config.scan.min_region_loc,
        });
        const graph = await repoCallGraph(root, scanned, extracted);
        const assertions = regionLiteralAssertions(scanned, extracted, graph);
        const pathRegions: CallPathRegion[] = regions.map((r) => {
          const region = extracted.get(r.file)?.regions.find((x) => x.id === r.id);
          return { ...(region as Region), file: r.file };
        });
        const extractors = new Map<LangId, Promise<RegionExtractor>>();
        const sources = new Map<string, string | undefined>();

        const plan = await planSession(
          queue,
          async (item) => {
            const measured = byId.get(item.regionId);
            if (!measured) return undefined;
            const region = extracted.get(measured.file)?.regions.find((r) => r.id === measured.id);
            if (!region) return undefined;
            if (!sources.has(measured.file)) {
              sources.set(
                measured.file,
                decodeUtf8(await readFile(join(root, measured.file)).catch(() => new Uint8Array())),
              );
            }
            const source = sources.get(measured.file);
            if (!source) return undefined;
            let extractor = extractors.get(measured.lang);
            if (!extractor) {
              extractor = LANGUAGES[measured.lang].createExtractor();
              extractors.set(measured.lang, extractor);
            }
            const mutants = await readRegionMutants(
              root,
              region.id,
              regionTextHash(source, region),
            );
            const built = drillsForRegion({
              extractor: await extractor,
              plugin: LANGUAGES[measured.lang].plugin,
              file: measured.file,
              source,
              region,
              mutants,
              untested: measured.testGap === 1,
              allowUnverified: config.drills.allow_unverified,
              stability: measured.card?.stability,
              graph,
              regions: pathRegions,
              assertions: assertions.get(region.id) ?? [],
            });
            const lines = source.split(/\r?\n/).slice(region.startLine - 1, region.endLine);
            return { built, extra: { measured, lines } };
          },
          {
            budgetMs: minutes * 60_000,
            mix: config.drills.mix,
            reviews: reviews.records,
            ...(only ? { only } : {}),
          },
        );

        // Verified drills for the next sessions are made while this one runs (section 11).
        await startBackgroundPrepare({ root, dir: dataDir, env: { ...process.env, ...env }, now });

        if (plan.length === 0) {
          const reason =
            queue.length === 0
              ? 'No drills are due, and no new agent-written code is waiting ' +
                `(new cards per day: ${config.drills.new_per_day}).`
              : `${queue.length} region(s) are waiting, but none has a drill ready${
                  only ? ` of type ${only}` : ''
                }. Run naur prepare to verify drills with your tests.`;
          io.stdout(`naur: nothing to drill right now. ${reason}\n`);
          return;
        }

        const started = performance.now();
        const clockNow = () => new Date(now.getTime() + (performance.now() - started));
        const planned: PlannedDrill[] = plan.map(({ item, drill, extra }) => ({
          region: extra.measured,
          kind: item.kind,
          drill,
          lineHashes: lineFingerprints(extra.lines.join('\n')),
          code: { firstLine: extra.measured.startLine, lines: extra.lines },
        }));
        const session = new DrillSession({
          plan: planned,
          regions,
          reviews: reviews.records,
          sessions: sessions.records,
          snapshots: snapshots.records,
          budgetMs: minutes * 60_000,
          desiredRetention: config.scheduler.desired_retention,
          clock: clockNow,
          writer: {
            card: (c) => appendRecord(dataDir, 'cards', c),
            review: (r) => appendRecord(dataDir, 'reviews', r),
            session: (s) => appendRecord(dataDir, 'sessions', s),
            snapshot: (s) => appendRecord(dataDir, 'coverage', s),
          },
        });

        let summary: EndSummary | undefined;
        if (plain) {
          const output = new Writable({
            write(chunk, _encoding, done) {
              io.stdout(String(chunk));
              done();
            },
          });
          summary = await runPlain(session, io.input ?? process.stdin, output, clockNow);
        } else {
          // ink and React load only here: other commands start without them.
          const [{ render }, { createElement }, { App }] = await Promise.all([
            import('ink'),
            import('react'),
            import('../ui/App.ts'),
          ]);
          const terminal = io.terminal as NonNullable<CliIo['terminal']>;
          // --no-color is a global option (naur --no-color drill works too).
          const color = globals.color !== false && !env.NO_COLOR;
          const app = render(
            createElement(App, {
              session,
              color,
              columns: Math.max(40, terminal.stdout.columns || 80),
              rows: Math.max(16, terminal.stdout.rows || 24),
              now: clockNow,
              onDone: (s: EndSummary) => {
                summary = s;
              },
            }),
            {
              stdin: terminal.stdin,
              stdout: terminal.stdout,
              exitOnCtrlC: false,
              patchConsole: false,
            },
          );
          await app.waitUntilExit();
          // Closed some other way (the terminal went away): save what there is.
          summary ??= await session.finish(session.over);
        }
        if (summary && summary.right + summary.partial + summary.wrong === 0 && !plain) {
          say('naur: no answers this time, nothing changed.\n');
        }
      } finally {
        await lock.release();
      }
    });
}
