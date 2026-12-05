// What naur report, badge, card and team share and view all need (Phase 11): one measurement,
// the same as naur status, so every output agrees with it. Also: the repository's name for
// people, the members' team files, and the one way these commands write files.
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { firstCommitSha, type GitRunner, remoteUrl } from '@naur/attribution';
import {
  coverageOf,
  directoryOf,
  FORGETTING_CURVE,
  repoId,
  type TeamFile,
  TeamFileSchema,
  teamView,
} from '@naur/core';
import type { ReportData, ReportTeam } from '@naur/report';
import { z } from 'zod';
import { type Globals, type RepoContext, repoContext } from './commands/context.ts';
import { canonicalPath } from './commands/mark.ts';
import { buildStatusReport, type StatusReport } from './commands/status.ts';
import { CliError } from './errors.ts';
import type { CliIo } from './io.ts';
import { gitUserEmail, type MeasuredRegion, measureRepo } from './measure/index.ts';
import { readStore } from './stores.ts';

/** Hotspot rows kept in the report: enough to filter, small enough to stay quick. */
export const REPORT_HOTSPOTS = 500;
export const TEAM_DIR = '.naur/team';
/** The member's random ID for this repository, kept in the personal data folder. */
export const MEMBER_FILE = 'team-member.json';

export interface Gathered {
  context: RepoContext;
  regions: MeasuredRegion[];
  status: StatusReport;
  history: ReportData['history'];
  /** owner/repo from the remote, else the folder's name. */
  repoName: string;
  github: { owner: string; repo: string } | undefined;
  repoId: string;
  userEmail: string | undefined;
}

/** Byte order, the same on every machine (localeCompare depends on the locale). */
export const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The host and path of a remote URL (https, ssh or scp-like "git@host:owner/repo"). Any user
 * name or token in it is dropped: it must never reach a report or a card.
 */
export function parseRemote(
  url: string | undefined,
): { host: string; parts: string[] } | undefined {
  if (!url) return undefined;
  const text = url.trim();
  let host: string;
  let path: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    try {
      const u = new URL(text);
      host = u.hostname;
      path = u.pathname;
    } catch {
      return undefined;
    }
  } else {
    const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(text);
    if (!scp) return undefined;
    host = scp[1] as string;
    path = scp[2] as string;
  }
  const parts = path
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .split('/')
    .filter(Boolean);
  return { host: host.toLowerCase(), parts };
}

/** owner and repo of a GitHub remote, else undefined. */
export function githubRepo(url: string | undefined): { owner: string; repo: string } | undefined {
  const r = parseRemote(url);
  if (!r || r.host !== 'github.com' || r.parts.length !== 2) return undefined;
  return { owner: r.parts[0] as string, repo: r.parts[1] as string };
}

/** "owner/repo" (the last two parts of the remote's path), else undefined. */
export function remoteName(url: string | undefined): string | undefined {
  const parts = parseRemote(url)?.parts ?? [];
  return parts.length >= 2 ? parts.slice(-2).join('/') : undefined;
}

export async function gather(io: CliIo, globals: Globals): Promise<Gathered> {
  const context = await repoContext(io, globals);
  const { git, config, now, dataDir } = context;
  const [cards, sessions, snapshots, userEmail, remote, first] = await Promise.all([
    readStore(dataDir, 'cards'),
    readStore(dataDir, 'sessions'),
    readStore(dataDir, 'coverage'),
    gitUserEmail(git),
    remoteUrl(git),
    firstCommitSha(git),
  ]);
  const measurement = await measureRepo({ git, config, now, cards: cards.records, userEmail });
  const status = buildStatusReport({
    regions: measurement.regions,
    path: '',
    now,
    sessions: sessions.records,
    snapshots: snapshots.records,
    files: measurement.files,
  });
  const history = snapshots.records
    .filter((s) => s.curve === FORGETTING_CURVE && Date.parse(s.at) <= now.getTime())
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((s) => ({ at: s.at, coverage: s.coverage, baseline: s.baseline }));
  return {
    context,
    regions: measurement.regions,
    status,
    history,
    repoName: remoteName(remote) ?? basename(git.root),
    github: githubRepo(remote),
    repoId: repoId(first ?? '', remote),
    userEmail,
  };
}

const MemberSchema = z.strictObject({
  schemaVersion: z.literal(1),
  member: z.string().regex(/^[0-9a-f]{16}$/),
});

/**
 * The member's ID for this repository: random, made once and kept in the personal data folder.
 * It cannot be worked back to a name or an email (a hash of the email could: every email is in
 * git log).
 */
export async function memberId(dataDir: string): Promise<string> {
  const file = join(dataDir, MEMBER_FILE);
  try {
    const parsed = MemberSchema.safeParse(JSON.parse(await readFile(file, 'utf8')));
    if (parsed.success) return parsed.data.member;
  } catch {
    // None yet: make one.
  }
  const member = randomBytes(8).toString('hex');
  await mkdir(dataDir, { recursive: true });
  await writeFile(file, `${JSON.stringify({ schemaVersion: 1, member })}\n`, 'utf8');
  return member;
}

export interface TeamFiles {
  /** One file per person: files committed by the same person are merged (best R kept). */
  files: TeamFile[];
  /** Files found, before merging. */
  found: number;
}

/**
 * The team files in .naur/team, one per person. Who a file belongs to is who last committed it
 * (git log); a file not committed yet is the current user's. So two files from one person (two
 * machines) count once, and files anyone could add by hand do not make up members. Invalid
 * files are skipped and named. Emails are used only here, to group, and never shown or kept.
 */
export async function readTeamFiles(
  git: GitRunner,
  userEmail: string | undefined,
  warn: (message: string) => void,
): Promise<TeamFiles> {
  const dir = join(git.root, TEAM_DIR);
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort(byCodeUnit);
  } catch {
    return { files: [], found: 0 };
  }
  const byPerson = new Map<string, TeamFile[]>();
  let found = 0;
  for (const name of names) {
    let file: TeamFile;
    try {
      const parsed = TeamFileSchema.safeParse(JSON.parse(await readFile(join(dir, name), 'utf8')));
      if (!parsed.success || `${parsed.data.member}.json` !== name) {
        warn(`skipped ${TEAM_DIR}/${name}: not a valid team file`);
        continue;
      }
      file = parsed.data;
    } catch {
      warn(`skipped ${TEAM_DIR}/${name}: not valid JSON`);
      continue;
    }
    found++;
    const { stdout } = await git.run(['log', '-1', '--format=%ae', '--', `${TEAM_DIR}/${name}`]);
    const person = (stdout.trim() || userEmail || `unknown:${name}`).toLowerCase();
    byPerson.set(person, [...(byPerson.get(person) ?? []), file]);
  }
  const files = [...byPerson.values()].map((group) => {
    if (group.length === 1) return group[0] as TeamFile;
    const regions: Record<string, number> = {};
    for (const f of group) {
      for (const [id, r] of Object.entries(f.regions)) regions[id] = Math.max(regions[id] ?? 0, r);
    }
    const ids = group.map((f) => f.member).sort(byCodeUnit);
    return { schemaVersion: 1 as const, member: ids[0] as string, regions };
  });
  return { files: files.sort((a, b) => byCodeUnit(a.member, b.member)), found };
}

/** The report's data from a gathered measurement. */
export function reportData(g: Gathered, team: readonly TeamFile[]): ReportData {
  const agentRegions = g.regions.filter((r) => r.state !== 'human');
  const byDir = new Map<string, MeasuredRegion[]>();
  for (const r of agentRegions) {
    const dir = directoryOf(r.file);
    byDir.set(dir, [...(byDir.get(dir) ?? []), r]);
  }
  const lines = new Map<string, number>();
  for (const r of agentRegions) {
    // A region written by several agents: its lines are split between them.
    const agents = r.agents.length > 0 ? r.agents : ['unknown-agent'];
    for (const a of agents) lines.set(a, (lines.get(a) ?? 0) + r.agentLines / agents.length);
  }
  const view = team.length > 0 ? teamView(g.regions, team) : undefined;
  const s = g.status;
  const hotspots = agentRegions
    .map((r) => ({
      file: r.file,
      name: r.qualifiedName,
      startLine: r.startLine,
      state: r.state as 'agent' | 'mixed',
      agentShare: round(r.agentShare),
      weight: round(r.weight),
      retrievability: round(r.retrievability),
      debt: round(r.weight * r.agentShare * (1 - r.retrievability)),
      agents: r.agents,
    }))
    .sort((a, b) => b.debt - a.debt || byCodeUnit(a.file, b.file) || a.startLine - b.startLine);
  return {
    repo: g.repoName,
    at: s.at,
    coverage: s.coverage,
    baseline: s.baseline,
    agentShare: s.agentShare,
    highConfidenceShare: s.highConfidenceShare,
    weeklyChange: s.weeklyChange,
    streakDays: s.streakDays,
    regions: s.regions,
    directories: [...byDir.keys()].sort(byCodeUnit).map((path) => {
      const group = byDir.get(path) as MeasuredRegion[];
      return {
        path,
        risk: group.reduce((sum, r) => sum + r.weight * r.agentShare, 0),
        coverage: coverageOf(group),
        regions: group.length,
      };
    }),
    hotspots: hotspots.slice(0, REPORT_HOTSPOTS),
    hotspotTotal: hotspots.length,
    history: g.history,
    agents: [...lines.entries()]
      .map(([agent, n]) => ({ agent, lines: Math.round(n) }))
      .sort((a, b) => b.lines - a.lines || byCodeUnit(a.agent, b.agent)),
    ...(view ? { team: teamFor(view) } : {}),
  };
}

function teamFor(view: ReturnType<typeof teamView>): ReportTeam {
  return {
    members: view.members,
    byDirectoryShown: view.byDirectoryShown,
    total: { team: view.total.team, twoPerson: view.total.twoPerson },
    directories: view.directories.map((d) => ({
      path: d.path,
      team: d.team,
      twoPerson: d.twoPerson,
    })),
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** True if `child` is strictly inside `parent` (both canonical). */
export function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Writes one of naur's output files, the only way report, badge, card and team share write.
 * CLAUDE.md rule 1: in the repository naur writes only under .naur/.
 *   - Without --out, the file goes to its place under .naur/ (`fallback`), and must really be
 *     there: a .naur/ folder or file that is a link to somewhere else is refused.
 *   - With --out, the file goes outside the repository, or under .naur/cache/ (so it can never
 *     replace naur's own files, such as config.toml or a team file).
 *   - A link at the final path is never followed.
 * Returns where it was written.
 */
export async function writeNaurFile(options: {
  root: string;
  cwd: string;
  out: string | undefined;
  fallback: string;
  data: string | Uint8Array;
}): Promise<string> {
  const { root, cwd, out, fallback } = options;
  const target = out === undefined ? join(root, fallback) : resolve(cwd, out);
  const realRoot = await canonicalPath(root);
  const realTarget = await canonicalPath(target);
  const naur = join(realRoot, '.naur');
  if (out === undefined) {
    if (!isInside(naur, realTarget)) {
      throw new CliError(
        `${fallback} leads outside the repository's .naur/ folder (a link?). naur did not write it.`,
      );
    }
  } else if (isInside(realRoot, realTarget) && !isInside(join(naur, 'cache'), realTarget)) {
    throw new CliError(
      `naur writes only under .naur/ in your repository. Use --out with a path outside the repository or under .naur/cache/ (not ${out}).`,
    );
  }
  const link = await lstat(target).then(
    (s) => s.isSymbolicLink(),
    () => false,
  );
  if (link) throw new CliError(`${target} is a link: naur does not write through links.`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, options.data);
  return target;
}
