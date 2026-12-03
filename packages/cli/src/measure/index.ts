// Measuring a repository: regions, attribution, risk and retrievability, ready for the coverage
// formulas in @naur/core (spec sections 6–9). Used by naur status and naur doctor.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  adaptersFor,
  attributeFiles,
  attributeRegion,
  collectSessionEvents,
  fileCacheStore,
  type GitRunner,
  headCommit,
  isUncommitted,
  type LineOrigin,
  lsFiles,
  readMarks,
  sessionEventsCacheStore,
  workingTreeStatus,
} from '@naur/attribution';
import {
  type AgentAdapter,
  type AgentId,
  applyCodeChange,
  type Card,
  type CoverageRegion,
  cardRetrievability,
  churnNorms,
  fanInNorms,
  type LangId,
  type LineLabel,
  type LogWarning,
  lineFingerprints,
  matchesAnyGlob,
  type NaurConfig,
  type Region,
  retrievability,
  riskWeight,
  splitLines,
} from '@naur/core';
import { repoCallGraph } from './callgraph.ts';
import { CHURN_DAYS, churnOf, readChurn } from './churn.ts';
import { LANGUAGES, languageOf } from './languages.ts';
import { extractAll } from './regions.ts';
import { fanInOf, testGapOf, testStems } from './signals.ts';

export interface MeasuredRegion extends CoverageRegion {
  lang: LangId;
  kind: Region['kind'];
  startLine: number;
  endLine: number;
  confidence: 'high' | 'medium' | 'low';
  agents: AgentId[];
  churn90d: number;
  callers: number;
  testGap: 0 | 0.5 | 1;
  /** Where R comes from: a review card, the authoring prior, or nothing (R = 0). */
  memory: 'review' | 'prior' | 'none';
  /** The region's content hash (section 7.1). */
  contentHash: string;
  /**
   * The region's card brought up to date with its code (partial forgetting applied), when
   * it has one. When the code changed it differs from the stored card, and is worked out again
   * from the stored card on every run until the region is drilled and its new card saved.
   */
  card?: Card;
}

export interface Measurement {
  /** Every region outside test files, sorted by file then start line. */
  regions: MeasuredRegion[];
  /** Source files measured (test files excluded) and test files seen. */
  files: { source: number; test: number };
  /** Agent-written lines per evidence source. */
  agentLinesBySource: Record<LineLabel['source'], number>;
  /** Problems reading agent logs (never fatal). */
  logWarnings: LogWarning[];
}

export interface MeasureOptions {
  git: GitRunner;
  config: NaurConfig;
  now: Date;
  /** Review cards from cards.jsonl (the latest record per region wins). */
  cards: readonly Card[];
  /** git config user.email, for the authoring prior (section 9.2). */
  userEmail: string | undefined;
  /** Default: adaptersFor(config.attribution.agents). */
  adapters?: readonly AgentAdapter[];
  /** Called with each step's duration in milliseconds (naur status --verbose). */
  onTiming?: (step: string, ms: number) => void;
}

/**
 * Vendored and built code, excluded by default (spec section 7.1) at any depth, on top of
 * [scan].ignore. Generated files are recognised by their header (isGenerated).
 */
export const VENDORED_GLOBS = [
  '**/node_modules/**',
  '**/dist/**',
  '**/build/**',
  '**/target/**',
  '**/vendor/**',
  '**/*.min.js',
];

/** Repo-relative files to measure: known language, not ignored or vendored, not naur's own. */
export function scanFiles(
  files: readonly string[],
  config: NaurConfig,
): { file: string; lang: LangId; isTest: boolean }[] {
  const enabled = config.scan.languages;
  const result: { file: string; lang: LangId; isTest: boolean }[] = [];
  for (const file of files) {
    if (file.startsWith('.naur/') || matchesAnyGlob(file, config.scan.ignore)) continue;
    if (matchesAnyGlob(file, VENDORED_GLOBS)) continue;
    const lang = languageOf(file, enabled);
    if (!lang) continue;
    result.push({ file, lang, isTest: matchesAnyGlob(file, LANGUAGES[lang].plugin.testFileGlobs) });
  }
  return result;
}

/** git config user.email, if set. */
export async function gitUserEmail(git: GitRunner): Promise<string | undefined> {
  const { stdout, exitCode } = await git.run(['config', '--get', 'user.email'], {
    allowExitCodes: [1],
  });
  return exitCode === 0 && stdout.trim() ? stdout.trim() : undefined;
}

/**
 * The current card per region: the last one appended to cards.jsonl. Not the newest
 * lastReview, because partial forgetting moves lastReview back on purpose (section 7.1).
 */
export function latestCards(cards: readonly Card[]): Map<string, Card> {
  const latest = new Map<string, Card>();
  for (const card of cards) latest.set(card.regionId, card);
  return latest;
}

/**
 * The authoring prior (section 9.2): if the user last authored most of a human region's
 * non-blank lines, its card starts at the latest of those authoring times (git's author time,
 * which a rebase or amend keeps). Uncommitted lines count as the user's, written now.
 * `usersAuthorTime` gives the author time of the user's own commits, undefined for others.
 */
export function authoringTime(
  lines: readonly number[],
  origins: readonly LineOrigin[],
  usersAuthorTime: (sha: string) => number | undefined,
  nowSeconds: number,
): number | undefined {
  let own = 0;
  let latest = 0;
  for (const line of lines) {
    const origin = origins[line - 1];
    if (!origin) continue;
    if (isUncommitted(origin.commit)) {
      own++;
      latest = Math.max(latest, nowSeconds);
    } else {
      const authored = usersAuthorTime(origin.commit);
      if (authored !== undefined) {
        own++;
        latest = Math.max(latest, authored);
      }
    }
  }
  return lines.length > 0 && own * 2 >= lines.length ? latest : undefined;
}

/** Author times of the given commits whose author e-mail is the user's (case-insensitive). */
export async function usersAuthorTimes(
  git: GitRunner,
  shas: readonly string[],
  email: string,
): Promise<Map<string, number>> {
  const times = new Map<string, number>();
  if (shas.length === 0) return times;
  const { stdout } = await git.run(
    ['log', '--no-show-signature', '--no-walk=unsorted', '--stdin', '--format=%H%x1f%ae%x1f%at'],
    { input: `${shas.join('\n')}\n` },
  );
  const wanted = email.toLowerCase();
  for (const line of stdout.split('\n')) {
    const [sha, author, time] = line.split('\x1f');
    if (sha && author?.toLowerCase() === wanted && time) times.set(sha, Number(time));
  }
  return times;
}

/**
 * Writes .naur/cache/.gitignore ("*") if it is missing, so caches never show up as files to
 * commit, even before `naur init` adds the cache folder to the repository's .gitignore.
 */
export async function ensureCacheIgnored(root: string): Promise<void> {
  const dir = join(root, '.naur', 'cache');
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(join(dir, '.gitignore'), '# naur caches: never committed\n*\n', {
      flag: 'wx',
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}

export async function measureRepo(options: MeasureOptions): Promise<Measurement> {
  const { git, config, now } = options;
  const root = git.root;
  const timed = async <T>(step: string, work: Promise<T>): Promise<T> => {
    const started = performance.now();
    const value = await work;
    options.onTiming?.(step, performance.now() - started);
    return value;
  };
  await ensureCacheIgnored(root);
  const scanned = scanFiles(await timed('list files', lsFiles(git)), config);
  const sourceFiles = scanned.filter((f) => !f.isTest);

  const logWarnings: LogWarning[] = [];
  const sources = config.attribution.sources;
  const [marks, sessionEvents, status, head] = await Promise.all([
    readMarks(root),
    sources.includes('session-logs')
      ? timed(
          'session logs',
          collectSessionEvents({
            repoRoot: root,
            adapters: options.adapters ?? adaptersFor(config.attribution.agents),
            cache: sessionEventsCacheStore(root),
            onWarning: (w) => logWarnings.push(w),
          }),
        )
      : Promise.resolve(undefined),
    workingTreeStatus(git),
    headCommit(git),
  ]);

  // Parsing runs in this process and git blame in child processes, so they overlap.
  const sourcePaths = sourceFiles.map((f) => f.file);
  const [extracted, attribution, touches] = await Promise.all([
    timed(
      'regions',
      extractAll({ root, files: scanned, minRegionLoc: config.scan.min_region_loc }),
    ),
    timed(
      'attribution',
      attributeFiles({
        git,
        files: sourcePaths,
        marks,
        sources,
        cache: fileCacheStore(root),
        ...(sessionEvents ? { sessionEvents } : {}),
        toleranceMinutes: config.attribution.match_tolerance_minutes,
      }),
    ),
    timed(
      'churn',
      readChurn(git, {
        since: new Date(now.getTime() - CHURN_DAYS * 86_400_000),
        currentFiles: new Set(sourcePaths),
        head,
        dirty: status.changed.size > 0,
      }),
    ),
  ]);
  const withRegions = sourceFiles.filter((f) => (extracted.get(f.file)?.regions.length ?? 0) > 0);
  const generated = (file: string) => extracted.get(file)?.generated === true;

  const graph = await timed('call graph', repoCallGraph(root, scanned, extracted));
  const stems = testStems(scanned);

  // Authors of the commits that last touched each line, for the authoring prior.
  const shas = new Set<string>();
  for (const origins of attribution.origins.values()) {
    for (const o of origins) if (!isUncommitted(o.commit)) shas.add(o.commit);
  }
  const authorTimes = options.userEmail
    ? await timed('authors', usersAuthorTimes(git, [...shas].sort(), options.userEmail))
    : new Map<string, number>();
  const scoringStarted = performance.now();

  const cards = latestCards(options.cards);
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const thresholds = {
    agent: config.attribution.agent_threshold,
    human: config.attribution.human_threshold,
  };
  const agentLinesBySource: Record<LineLabel['source'], number> = {
    'session-log': 0,
    trailer: 0,
    'bot-author': 0,
    manual: 0,
    default: 0,
  };

  type Draft = Omit<MeasuredRegion, 'weight'> & { lines: number[] };
  const drafts: Draft[] = [];
  for (const { file, lang } of withRegions) {
    const fileRegions = extracted.get(file)?.regions ?? [];
    let text: string;
    try {
      text = await readFile(join(root, file), 'utf8');
    } catch {
      continue;
    }
    const lines = splitLines(text);
    const labels = attribution.files.get(file) ?? [];
    const byLine = new Map(labels.map((l) => [l.line, l]));
    const origins = attribution.origins.get(file) ?? [];
    for (const region of fileRegions) {
      const attributed = attributeRegion(region, labels, lines, thresholds);
      const counted: number[] = [];
      let agentLines = 0;
      let high = 0;
      for (let line = region.startLine; line <= region.endLine; line++) {
        if ((lines[line - 1] ?? '').trim() === '') continue;
        counted.push(line);
        const label = byLine.get(line);
        if (label?.author === 'agent') {
          agentLines++;
          agentLinesBySource[label.source]++;
          if (label.confidence === 'high') high++;
        }
      }
      const stored = cards.get(region.id);
      // The card as it stands for today's code: less R when the code changed (section 7.1).
      const card =
        stored && stored.contentHash !== undefined && stored.contentHash !== region.contentHash
          ? applyCodeChange(
              stored,
              region.contentHash,
              lineFingerprints(lines.slice(region.startLine - 1, region.endLine).join('\n')),
              now,
            )
          : stored;
      let r = 0;
      let memory: MeasuredRegion['memory'] = 'none';
      if (card) {
        r = cardRetrievability(card, now);
        memory = 'review';
      } else if (attributed.state === 'human' && options.userEmail) {
        const authored = authoringTime(counted, origins, (sha) => authorTimes.get(sha), nowSeconds);
        if (authored !== undefined) {
          r = retrievability(
            (nowSeconds - authored) / 86_400,
            config.scheduler.author_prior_stability_days,
          );
          memory = 'prior';
        }
      }
      drafts.push({
        id: region.id,
        file,
        lang,
        kind: region.kind,
        name: region.name,
        qualifiedName: region.qualifiedName,
        startLine: region.startLine,
        endLine: region.endLine,
        state: attributed.state,
        agentShare: attributed.agentShare,
        confidence: attributed.confidence,
        agents: attributed.agents,
        retrievability: r,
        memory,
        loc: counted.length,
        agentLines,
        highConfidenceAgentLines: high,
        churn90d: churnOf(touches.get(file), region.startLine, region.endLine),
        callers: fanInOf(region.id, graph),
        testGap: testGapOf(region, graph, stems),
        lines: counted,
        contentHash: region.contentHash,
        ...(card ? { card } : {}),
      });
    }
  }

  const churn = churnNorms(drafts.map((d) => d.churn90d));
  const fanIn = fanInNorms(drafts.map((d) => d.callers));
  const weights = {
    churn: config.risk.churn_weight,
    fanIn: config.risk.fan_in_weight,
    testGap: config.risk.test_gap_weight,
  };
  const regions: MeasuredRegion[] = drafts.map(({ lines: _lines, ...d }, i) => ({
    ...d,
    weight: riskWeight(
      { loc: d.loc, churn90d: churn[i] ?? 0, fanIn: fanIn[i] ?? 0, testGap: d.testGap },
      weights,
    ),
  }));
  regions.sort((a, b) =>
    a.file === b.file
      ? a.startLine - b.startLine || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      : a.file < b.file
        ? -1
        : 1,
  );
  options.onTiming?.('scoring', performance.now() - scoringStarted);
  return {
    regions,
    files: {
      source: sourceFiles.filter((f) => !generated(f.file)).length,
      test: scanned.length - sourceFiles.length,
    },
    agentLinesBySource,
    logWarnings,
  };
}
