// naur status: understanding coverage, human baseline, agent share, confidence and the top 5
// debt hotspots (spec sections 9, 14 and 15.1). Appends a coverage.jsonl snapshot at most once
// an hour. Writes nothing in the repository except naur's caches under .naur/cache/.
import {
  type AgentId,
  type CoverageSnapshot,
  type CoverageSummary,
  coverageSummary,
  directoryOf,
  FORGETTING_CURVE,
  hotspots,
  type SessionRecord,
} from '@naur/core';
import type { Command } from 'commander';
import { CliError } from '../errors.ts';
import { ExitCode } from '../exit-codes.ts';
import type { CliIo } from '../io.ts';
import { gitUserEmail, type MeasuredRegion, measureRepo } from '../measure/index.ts';
import { appendRecord, readStore } from '../stores.ts';
import { type Globals, isUnder, repoContext, repoRelativePath } from './context.ts';

export const STATUS_SCHEMA_VERSION = 1;
const HOTSPOT_COUNT = 5;
const SNAPSHOT_INTERVAL_MS = 60 * 60 * 1000;
const WEEK_MS = 7 * 86_400_000;

/** Rounds to 6 decimals, so JSON output does not carry floating-point noise. */
const round = (x: number) => Math.round(x * 1e6) / 1e6;
const roundOrNull = (x: number | null) => (x === null ? null : round(x));

/** A local calendar day, "YYYY-MM-DD". */
function localDay(time: Date): string {
  const y = time.getFullYear();
  const m = String(time.getMonth() + 1).padStart(2, '0');
  const d = String(time.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Days in a row, ending today or yesterday, with at least one completed session (section 11).
 * A streak is not broken until a whole day passes without a session.
 */
export function streakDays(sessions: readonly SessionRecord[], now: Date): number {
  const days = new Set(
    sessions
      .filter((s) => s.completed && !Number.isNaN(Date.parse(s.endedAt)))
      .map((s) => localDay(new Date(s.endedAt))),
  );
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (!days.has(localDay(day))) day.setDate(day.getDate() - 1);
  let streak = 0;
  while (days.has(localDay(day))) {
    streak++;
    day.setDate(day.getDate() - 1);
  }
  return streak;
}

/** Coverage now minus coverage at the latest snapshot at least a week old (null if none). */
export function weeklyChange(
  snapshots: readonly CoverageSnapshot[],
  now: Date,
  coverage: number | null,
): number | null {
  if (coverage === null) return null;
  const cutoff = now.getTime() - WEEK_MS;
  let best: CoverageSnapshot | undefined;
  for (const s of snapshots) {
    const at = Date.parse(s.at);
    // A snapshot from another forgetting curve is not comparable (section 11, Phase 9).
    if (s.coverage === null || Number.isNaN(at) || at > cutoff || s.curve !== FORGETTING_CURVE)
      continue;
    if (!best || at >= Date.parse(best.at)) best = s;
  }
  return best?.coverage === null || best === undefined ? null : coverage - best.coverage;
}

/** True if no snapshot was taken in the last hour. */
export function snapshotDue(snapshots: readonly CoverageSnapshot[], now: Date): boolean {
  return !snapshots.some((s) => {
    const age = now.getTime() - Date.parse(s.at);
    return age >= 0 && age < SNAPSHOT_INTERVAL_MS;
  });
}

export interface StatusReport {
  schemaVersion: number;
  at: string;
  /** Repo-relative folder or file the numbers are restricted to, or null for everything. */
  path: string | null;
  coverage: number | null;
  baseline: number | null;
  agentShare: number;
  highConfidenceShare: number;
  weeklyChange: number | null;
  streakDays: number;
  regions: CoverageSummary['counts'];
  agents: AgentId[];
  files: { source: number; test: number };
  hotspots: {
    rank: number;
    id: string;
    file: string;
    name: string;
    qualifiedName: string;
    startLine: number;
    state: MeasuredRegion['state'];
    agentShare: number;
    weight: number;
    retrievability: number;
    debt: number;
  }[];
  directories: {
    path: string;
    coverage: number | null;
    baseline: number | null;
    regions: number;
  }[];
}

export function buildStatusReport(input: {
  regions: readonly MeasuredRegion[];
  path: string;
  now: Date;
  sessions: readonly SessionRecord[];
  snapshots: readonly CoverageSnapshot[];
  files: { source: number; test: number };
}): StatusReport {
  const regions = input.regions.filter((r) => isUnder(r.file, input.path));
  const summary = coverageSummary(regions);
  const agents = [
    ...new Set(regions.filter((r) => r.state !== 'human').flatMap((r) => r.agents)),
  ].sort();
  const byDirectory = new Map<string, MeasuredRegion[]>();
  for (const r of regions) {
    const dir = directoryOf(r.file);
    byDirectory.set(dir, [...(byDirectory.get(dir) ?? []), r]);
  }
  return {
    schemaVersion: STATUS_SCHEMA_VERSION,
    at: input.now.toISOString(),
    path: input.path === '' ? null : input.path,
    coverage: roundOrNull(summary.coverage),
    baseline: roundOrNull(summary.baseline),
    agentShare: round(summary.agentShare),
    highConfidenceShare: round(summary.highConfidenceShare),
    // Snapshots cover the whole repository, so a restricted view has no weekly change.
    weeklyChange:
      input.path === ''
        ? roundOrNull(weeklyChange(input.snapshots, input.now, summary.coverage))
        : null,
    streakDays: streakDays(input.sessions, input.now),
    regions: summary.counts,
    agents,
    files: input.files,
    hotspots: hotspots(regions, HOTSPOT_COUNT).map((h, i) => ({
      rank: i + 1,
      id: h.id,
      file: h.file,
      name: h.name,
      qualifiedName: h.qualifiedName,
      startLine: h.startLine,
      state: h.state,
      agentShare: round(h.agentShare),
      weight: round(h.weight),
      retrievability: round(h.retrievability),
      debt: round(h.debt),
    })),
    directories: [...byDirectory.keys()].sort().map((dir) => {
      const group = byDirectory.get(dir) as MeasuredRegion[];
      const s = coverageSummary(group);
      return {
        path: dir,
        coverage: roundOrNull(s.coverage),
        baseline: roundOrNull(s.baseline),
        regions: group.length,
      };
    }),
  };
}

const percent = (x: number) => `${Math.round(x * 100)}%`;

/** The text view of section 15.1. */
export function renderStatus(report: StatusReport, sessionMinutes: number): string {
  const label = (text: string) => `  ${text.padEnd(25)}`;
  const out: string[] = [
    `naur  understanding coverage${report.path ? `  (${report.path})` : ''}`,
    '',
  ];
  if (report.coverage === null) {
    out.push(`${label('Understanding coverage')}n/a   (no agent-written code found)`);
  } else {
    const change =
      report.weeklyChange === null
        ? ''
        : `   (${report.weeklyChange >= 0 ? '+' : '-'}${Math.round(Math.abs(report.weeklyChange) * 100)}% this week)`;
    out.push(`${label('Understanding coverage')}${percent(report.coverage)}${change}`);
  }
  out.push(
    `${label('Human baseline')}${report.baseline === null ? 'n/a' : percent(report.baseline)}`,
  );
  const confidence =
    report.agentShare > 0
      ? `   attribution confidence: high for ${percent(report.highConfidenceShare)} of agent lines`
      : '';
  out.push(`${label('Agent share of code')}${percent(report.agentShare)}${confidence}`);
  out.push(`${label('Streak')}${report.streakDays} ${report.streakDays === 1 ? 'day' : 'days'}`);
  out.push('');
  if (report.hotspots.length > 0) {
    out.push('  Top debt hotspots (risk x unknown)');
    const fileWidth = Math.max(...report.hotspots.map((h) => h.file.length));
    const nameWidth = Math.max(...report.hotspots.map((h) => h.qualifiedName.length));
    for (const h of report.hotspots) {
      out.push(
        `  ${String(h.rank).padStart(2)}  ${h.file.padEnd(fileWidth)}   ${h.qualifiedName.padEnd(nameWidth)}   ` +
          `w=${h.weight.toFixed(1).padStart(4)}  ${h.state.padEnd(5)} ${percent(h.agentShare).padStart(4)}  ` +
          `R=${h.retrievability.toFixed(2)}`,
      );
    }
    out.push('');
  } else if (report.coverage !== null) {
    out.push('  No debt hotspots: you know every agent-written region well.', '');
  }
  out.push(`  Run "naur drill" for a ${sessionMinutes}-minute session.`);
  return `${out.join('\n')}\n`;
}

/** Parses --min: a percentage from 0 to 100. */
export function parseMin(value: string): number {
  const min = Number(value.replace(/%$/, ''));
  if (value.trim() === '' || !Number.isFinite(min) || min < 0 || min > 100) {
    throw new CliError(`--min ${value} is not a percentage from 0 to 100.`);
  }
  return min;
}

interface StatusOptions {
  min?: string;
  path?: string;
}

export function registerStatusCommand(program: Command, io: CliIo): void {
  program
    .command('status')
    .description('show understanding coverage, human baseline, agent share and debt hotspots')
    .option('--min <pct>', 'exit with code 3 if coverage is below this percentage')
    .option('--path <dir>', 'only regions in this folder or file')
    .action(async (options: StatusOptions, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const min = options.min === undefined ? undefined : parseMin(options.min);
      const context = await repoContext(io, globals);
      const { git, config, now, dataDir } = context;
      const path = options.path ? await repoRelativePath(git.root, io.cwd, options.path) : '';

      const [cards, sessions, snapshots, userEmail] = await Promise.all([
        readStore(dataDir, 'cards'),
        readStore(dataDir, 'sessions'),
        readStore(dataDir, 'coverage'),
        gitUserEmail(git),
      ]);
      for (const [name, store] of [
        ['cards.jsonl', cards],
        ['sessions.jsonl', sessions],
        ['coverage.jsonl', snapshots],
      ] as const) {
        if (store.invalidLines.length > 0) {
          io.stderr(
            `naur: skipped ${store.invalidLines.length} unreadable line(s) in ${name} (lines ${store.invalidLines.join(', ')}).\n`,
          );
        }
      }

      const measurement = await measureRepo({
        git,
        config,
        now,
        cards: cards.records,
        userEmail,
        ...(globals.verbose
          ? {
              onTiming: (step: string, ms: number) =>
                io.stderr(`naur: ${step} ${Math.round(ms)} ms\n`),
            }
          : {}),
      });
      if (globals.verbose) {
        for (const w of measurement.logWarnings) {
          io.stderr(`naur: ${w.file}${w.line ? `:${w.line}` : ''}: ${w.message}\n`);
        }
      }
      const report = buildStatusReport({
        regions: measurement.regions,
        path,
        now,
        sessions: sessions.records,
        snapshots: snapshots.records,
        files: measurement.files,
      });
      const measured = report.regions.agent + report.regions.mixed + report.regions.human;
      if (measured === 0) {
        throw new CliError(
          `Nothing to measure${path ? ` in ${path}` : ''}: no functions of at least ` +
            `${config.scan.min_region_loc} lines in ${config.scan.languages.join(', ')} files. ` +
            'Check [scan] in .naur/config.toml.',
          ExitCode.NothingToMeasure,
        );
      }

      if (path === '' && snapshotDue(snapshots.records, now)) {
        try {
          await appendRecord(dataDir, 'coverage', {
            schemaVersion: 2,
            at: report.at,
            curve: FORGETTING_CURVE,
            coverage: report.coverage,
            baseline: report.baseline,
            agentShare: report.agentShare,
            highConfidenceShare: report.highConfidenceShare,
            regions: report.regions,
            agents: report.agents,
          });
        } catch (error) {
          io.stderr(`naur: could not save the coverage snapshot in ${dataDir}: ${String(error)}\n`);
        }
      }

      if (globals.json) io.stdout(`${JSON.stringify(report, null, 2)}\n`);
      else if (!globals.quiet) io.stdout(renderStatus(report, config.drills.session_minutes));

      if (min !== undefined && report.coverage === null) {
        // Nothing agent-written means nothing below the bar, but a CI gate should say so:
        // broken attribution would look the same.
        io.stderr(
          `naur: --min ${min}% not checked: no agent-written code was found${path ? ` in ${path}` : ''}. ` +
            'Run "naur doctor" if you expected some.\n',
        );
      }
      if (min !== undefined && report.coverage !== null && report.coverage * 100 < min) {
        throw new CliError(
          `Understanding coverage ${percent(report.coverage)} is below --min ${min}%.`,
          ExitCode.CoverageBelowMin,
        );
      }
    });
}
