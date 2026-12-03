// naur doctor: attribution sources found, attribution confidence, test command health and
// problems (spec section 14). --fix only adds the cache folder to .gitignore.
import { access, readFile, writeFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { adaptersFor, type GitRunner, headCommit, lsFiles, readMarks } from '@naur/attribution';
import {
  type AgentId,
  coverageSummary,
  type LangId,
  type LineLabel,
  type NaurConfig,
} from '@naur/core';
import type { Command } from 'commander';
import { currentPlatform, loadConfig } from '../config.ts';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { gitUserEmail, measureRepo, scanFiles } from '../measure/index.ts';
import { LANGUAGES } from '../measure/languages.ts';
import { personalDataDir, readStore } from '../stores.ts';
import { type Globals, nowFrom, openRepo, repoContext } from './context.ts';
import { aiDoctorReport, renderAiDoctor } from './doctor-ai.ts';
import {
  CACHE_IGNORE,
  CONFIG_FILE,
  gitIgnoresCache,
  ignoresCache,
  withCacheIgnored,
} from './init.ts';

/** True if `program` can be started: an existing path, or found on PATH (with PATHEXT on Windows). */
export async function canRun(
  program: string,
  env: Record<string, string | undefined>,
  cwd: string,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  const exists = async (path: string) => {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  };
  const extensions =
    platform === 'win32'
      ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)]
      : [''];
  if (program.includes('/') || program.includes('\\') || isAbsolute(program)) {
    const base = isAbsolute(program) ? program : join(cwd, program);
    for (const ext of extensions) if (await exists(base + ext)) return true;
    return false;
  }
  const path = env.PATH ?? env.Path ?? '';
  for (const dir of path.split(platform === 'win32' ? ';' : delimiter).filter(Boolean)) {
    for (const ext of extensions) if (await exists(join(dir, program + ext))) return true;
  }
  return false;
}

export interface DoctorReport {
  root: string;
  head: string | null;
  config: { file: string; state: 'ok' | 'missing' | 'invalid'; message?: string };
  cacheIgnored: boolean;
  dataDir: string;
  sources: {
    manual: { enabled: boolean; marks: number };
    sessionLogs: {
      enabled: boolean;
      agents: {
        agent: AgentId;
        supported: boolean;
        logs: number;
        capability: ('lines' | 'sessions-only')[];
      }[];
    };
    trailers: { enabled: boolean };
    botAuthors: { enabled: boolean };
  };
  attribution: {
    agentLines: number;
    bySource: Record<LineLabel['source'], number>;
    highConfidenceShare: number;
    logWarnings: number;
  } | null;
  tests: { lang: LangId; command: string | null; runnable: boolean }[];
  problems: string[];
  fixed: string[];
}

async function sessionLogAgents(
  root: string,
  agents: readonly AgentId[],
): Promise<DoctorReport['sources']['sessionLogs']['agents']> {
  const adapters = new Map(adaptersFor(agents).map((a) => [a.id, a]));
  const result: DoctorReport['sources']['sessionLogs']['agents'] = [];
  for (const agent of [...new Set(agents)]) {
    const adapter = adapters.get(agent);
    if (!adapter) {
      result.push({ agent, supported: false, logs: 0, capability: [] });
      continue;
    }
    const logs = await adapter.locate(root).catch(() => [] as string[]);
    const capabilities = new Set<'lines' | 'sessions-only'>();
    for (const log of logs) {
      capabilities.add(
        (await adapter.capabilityOf?.(log).catch(() => undefined)) ?? adapter.capability ?? 'lines',
      );
    }
    result.push({
      agent,
      supported: true,
      logs: logs.length,
      capability: [...capabilities].sort(),
    });
  }
  return result;
}

async function testHealth(
  root: string,
  languages: readonly LangId[],
  config: NaurConfig,
  env: Record<string, string | undefined>,
): Promise<DoctorReport['tests']> {
  if (config.tests.command !== 'auto') {
    const program = config.tests.command.trim().split(/\s+/)[0] ?? '';
    return [
      {
        lang: languages[0] ?? 'ts',
        command: config.tests.command,
        runnable: await canRun(program, env, root),
      },
    ];
  }
  return Promise.all(
    languages.map(async (lang) => {
      const detected = await LANGUAGES[lang].plugin.detectTestCommand(root);
      if (!detected) return { lang, command: null, runnable: false };
      return {
        lang,
        command: detected.argv.join(' '),
        runnable: await canRun(detected.argv[0] ?? '', env, detected.cwd),
      };
    }),
  );
}

async function buildReport(io: CliIo, globals: Globals, fix: boolean): Promise<DoctorReport> {
  const env = io.env ?? process.env;
  const git: GitRunner = await openRepo(io, globals.repo);
  const root = git.root;
  const problems: string[] = [];
  const fixed: string[] = [];

  let config: NaurConfig | undefined;
  let configState: DoctorReport['config'] = { file: CONFIG_FILE, state: 'ok' };
  try {
    await access(join(root, CONFIG_FILE));
  } catch {
    configState = { file: CONFIG_FILE, state: 'missing' };
    problems.push(`${CONFIG_FILE} is missing; naur uses its defaults. Run "naur init".`);
  }
  try {
    config = await loadConfig(root);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    configState = { file: CONFIG_FILE, state: 'invalid', message };
    problems.push(message);
  }

  let gitignore = '';
  try {
    gitignore = await readFile(join(root, '.gitignore'), 'utf8');
  } catch {
    // no .gitignore yet
  }
  let cacheIgnored = (await gitIgnoresCache(git)) || ignoresCache(gitignore);
  if (!cacheIgnored && fix) {
    await writeFile(join(root, '.gitignore'), withCacheIgnored(gitignore), 'utf8');
    cacheIgnored = true;
    fixed.push(`Added ${CACHE_IGNORE} to .gitignore.`);
  } else if (!cacheIgnored) {
    problems.push(`.gitignore does not ignore ${CACHE_IGNORE}. Run "naur doctor --fix" to add it.`);
  }

  const head = (await headCommit(git)) ?? null;
  if (head === null)
    problems.push('The repository has no commits yet, so git gives no attribution.');
  const dataDir = await personalDataDir(git, { ...currentPlatform(), env });

  const effective = config;
  const sources = effective?.attribution.sources ?? [];
  const marks = await readMarks(root).catch((error: unknown) => {
    problems.push(error instanceof Error ? error.message : String(error));
    return [];
  });
  const agents = effective ? await sessionLogAgents(root, effective.attribution.agents) : [];
  for (const a of agents) {
    if (!a.supported)
      problems.push(
        `Session logs of ${a.agent} are not supported yet; its trailers and bot commits still count.`,
      );
  }
  if (effective && sources.includes('session-logs') && agents.every((a) => a.logs === 0)) {
    problems.push(
      'No agent session logs found for this repository; attribution relies on trailers, bot authors and marks.',
    );
  }

  let attribution: DoctorReport['attribution'] = null;
  let tests: DoctorReport['tests'] = [];
  if (effective) {
    const files = scanFiles(await lsFiles(git), effective);
    const languages = (Object.keys(LANGUAGES) as LangId[]).filter((l) =>
      files.some((f) => f.lang === l),
    );
    const cards = await readStore(dataDir, 'cards').catch(() => ({ records: [] }));
    const measurement = await measureRepo({
      git,
      config: effective,
      now: nowFrom(env),
      cards: cards.records,
      userEmail: await gitUserEmail(git),
    });
    const summary = coverageSummary(measurement.regions);
    const agentLines = Object.values(measurement.agentLinesBySource).reduce((a, b) => a + b, 0);
    attribution = {
      agentLines,
      bySource: measurement.agentLinesBySource,
      highConfidenceShare: Math.round(summary.highConfidenceShare * 1e6) / 1e6,
      logWarnings: measurement.logWarnings.length,
    };
    if (measurement.logWarnings.length > 0) {
      problems.push(
        `${measurement.logWarnings.length} problem(s) reading agent logs; run "naur status --verbose" to see them.`,
      );
    }
    if (measurement.regions.length === 0) {
      problems.push('Nothing to measure: no functions found in the configured languages.');
    }
    tests = await testHealth(root, languages, effective, env);
    for (const t of tests) {
      if (t.command === null)
        problems.push(
          `No test command detected for ${t.lang}; set [tests].command in ${CONFIG_FILE}.`,
        );
      else if (!t.runnable)
        problems.push(
          `The test command "${t.command}" cannot be started: ${t.command.split(' ')[0]} is not on PATH.`,
        );
    }
  }

  return {
    root,
    head,
    config: configState,
    cacheIgnored,
    dataDir,
    sources: {
      manual: { enabled: sources.includes('manual'), marks: marks.length },
      sessionLogs: { enabled: sources.includes('session-logs'), agents },
      trailers: { enabled: sources.includes('trailers') },
      botAuthors: { enabled: sources.includes('bot-authors') },
    },
    attribution,
    tests,
    problems,
    fixed,
  };
}

const onOff = (enabled: boolean) => (enabled ? 'on' : 'off');

export function renderDoctor(r: DoctorReport): string {
  const out: string[] = [`naur doctor  ${r.root}`, ''];
  const row = (label: string, value: string) => out.push(`  ${label.padEnd(16)}${value}`);
  row('Repository', r.head ? `HEAD ${r.head.slice(0, 12)}` : 'no commits yet');
  row(
    'Config',
    r.config.state === 'ok' ? `${r.config.file} ok` : `${r.config.file} ${r.config.state}`,
  );
  row('Cache ignored', r.cacheIgnored ? 'yes' : 'no');
  row('Personal data', r.dataDir);
  out.push('', '  Attribution sources');
  row('  manual marks', `${onOff(r.sources.manual.enabled)}, ${r.sources.manual.marks} mark(s)`);
  row('  session logs', onOff(r.sources.sessionLogs.enabled));
  for (const a of r.sources.sessionLogs.agents) {
    const detail = !a.supported
      ? 'not supported yet'
      : a.logs === 0
        ? 'none found'
        : `${a.logs} found (${a.capability.map((c) => (c === 'lines' ? 'shows lines written' : 'sessions only')).join(', ')})`;
    row(`    ${a.agent}`, detail);
  }
  row('  trailers', onOff(r.sources.trailers.enabled));
  row('  bot authors', onOff(r.sources.botAuthors.enabled));
  if (r.attribution) {
    out.push('', '  Agent-written lines');
    const parts = (Object.entries(r.attribution.bySource) as [string, number][])
      .filter(([, n]) => n > 0)
      .map(([source, n]) => `${source} ${n}`);
    row('  by evidence', parts.length > 0 ? parts.join(', ') : 'none found');
    row(
      '  confidence',
      `high for ${Math.round(r.attribution.highConfidenceShare * 100)}% of agent lines`,
    );
  }
  if (r.tests.length > 0) {
    out.push('', '  Tests');
    for (const t of r.tests) {
      row(
        `  ${t.lang}`,
        t.command === null
          ? 'not detected'
          : `${t.command}  (${t.runnable ? 'ok' : 'cannot start'})`,
      );
    }
  }
  out.push('');
  for (const f of r.fixed) out.push(`  Fixed: ${f}`);
  if (r.problems.length === 0) out.push('  No problems found.');
  else {
    out.push('  Problems');
    for (const p of r.problems) out.push(`   - ${p}`);
  }
  return `${out.join('\n')}\n`;
}

export function registerDoctorCommand(program: Command, io: CliIo): void {
  program
    .command('doctor')
    .description('show attribution sources, confidence, test command health and problems')
    .option('--fix', `add ${CACHE_IGNORE} to .gitignore if it is missing`)
    .option('--ai', 'show the AI layer: engines found, consent, and the requests sent')
    .action(async (options: { fix?: boolean; ai?: boolean }, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      if (options.ai) {
        const { config, dataDir, env, now } = await repoContext(io, globals);
        const report = await aiDoctorReport(config, env, dataDir, now);
        io.stdout(
          globals.json
            ? `${JSON.stringify(report, null, 2)}
`
            : renderAiDoctor(report),
        );
        return;
      }
      const report = await buildReport(io, globals, options.fix === true);
      if (globals.json) io.stdout(`${JSON.stringify(report, null, 2)}\n`);
      else if (!globals.quiet || report.problems.length > 0) io.stdout(renderDoctor(report));
      if (report.config.state === 'invalid') {
        throw new CliError(`${CONFIG_FILE} is invalid; see the problems above.`);
      }
    });
}
