// Phase 11 commands on a small real git repository: naur report, badge, card and team share /
// view. Every folder naur could read is redirected to a temporary home.
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TeamFileSchema } from '@naur/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { exitCodeFor } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { createProgram } from '../program.ts';
import {
  byCodeUnit,
  type Gathered,
  githubRepo,
  isInside,
  parseRemote,
  REPORT_HOTSPOTS,
  remoteName,
  reportData,
  writeNaurFile,
} from '../report-data.ts';
import { svgToPng } from './card.ts';
import { openerFor, openWithSystem } from './report.ts';
import { renderTeamView } from './team.ts';

vi.setConfig({ testTimeout: 60_000 });

const work = mkdtempSync(join(tmpdir(), 'naur-phase11-'));
const home = join(work, 'home');
const repo = join(work, 'shop');
const NOW = '2026-12-05T12:00:00.000Z';
const EMAIL = 'me@example.com';

const git = (args: string[], env: NodeJS.ProcessEnv = process.env) =>
  execFileSync('git', ['-C', repo, ...args], { env, encoding: 'utf8' });

function write(file: string, text: string) {
  mkdirSync(join(repo, file, '..'), { recursive: true });
  writeFileSync(join(repo, file), text);
}

beforeAll(() => {
  mkdirSync(home, { recursive: true });
  for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_DATA_HOME']) {
    vi.stubEnv(name, home);
  }
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, '.claude'));
  vi.stubEnv('CODEX_HOME', join(home, '.codex'));
  vi.stubEnv('COPILOT_HOME', join(home, '.copilot'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(home, 'gitconfig'));
  vi.stubEnv('NAUR_NOW', NOW);
  mkdirSync(repo, { recursive: true });
  git(['init', '--quiet', '-b', 'main']);
  git(['config', 'user.email', EMAIL]);
  git(['config', 'user.name', 'Me']);
  git(['remote', 'add', 'origin', 'https://github.com/naur-dev/shop.git']);
  write(
    'src/billing/invoice.ts',
    `export function computeTotals(items: number[]): number {
  let total = 0;
  for (const item of items) {
    total += item;
  }
  return total * 1.2;
}
`,
  );
  write(
    'src/ui/cart.ts',
    `export function renderCart(lines: string[]): string {
  const out: string[] = [];
  for (const line of lines) {
    out.push(\`- \${line}\`);
  }
  return out.join('\\n');
}
`,
  );
  git(['add', '.']);
  git(['commit', '--quiet', '-m', 'Add shop\n\nCo-Authored-By: Claude <noreply@anthropic.com>'], {
    ...process.env,
    GIT_AUTHOR_DATE: '2026-11-20T12:00:00Z',
    GIT_COMMITTER_DATE: '2026-11-20T12:00:00Z',
  });
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(work, { recursive: true, force: true });
});

async function naur(args: string[], extra: Partial<CliIo> = {}) {
  let stdout = '';
  let stderr = '';
  const io: CliIo = {
    cwd: repo,
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    env: process.env,
    interactive: false,
    ...extra,
  };
  const program = createProgram(io).configureOutput({
    writeOut: (t) => (stdout += t),
    writeErr: (t) => (stderr += t),
  });
  try {
    await program.parseAsync(['node', 'naur', ...args]);
    return { stdout, stderr, exitCode: 0 };
  } catch (error) {
    return { stdout, stderr: `${stderr}${String(error)}`, exitCode: exitCodeFor(error) };
  }
}

const read = (file: string) => readFileSync(join(repo, file), 'utf8');

describe('naur report', () => {
  it('writes one self-contained file into .naur/cache, the same every time', async () => {
    const run = await naur(['report']);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(run.stdout).toMatch(/report\.html\. It loads nothing from the network/);
    const html = read('.naur/cache/report.html');
    expect(html).toContain('<title>naur report: naur-dev/shop</title>');
    expect(html).toContain('computeTotals');
    expect(html).toContain('<svg id="treemap"');
    expect(html).not.toMatch(/<link|\ssrc=/);
    await naur(['report']);
    expect(read('.naur/cache/report.html')).toBe(html);
    // git ignores .naur/cache only once init has run; the file is still under .naur.
    expect(git(['status', '--porcelain', 'src'])).toBe('');
  });

  it('writes elsewhere with --out, but never into the working tree outside .naur', async () => {
    const outside = join(work, 'elsewhere', 'r.html');
    const run = await naur(['report', '--out', outside, '--json']);
    expect(JSON.parse(run.stdout)).toEqual({ path: outside });
    expect(existsSync(outside)).toBe(true);
    const refused = await naur(['report', '--out', 'src/report.html']);
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toMatch(/writes only under \.naur/);
    expect(existsSync(join(repo, 'src', 'report.html'))).toBe(false);
    expect((await naur(['report', '--out', '.naur/cache/mine.html'])).exitCode).toBe(0);
  });

  it('says how many hotspots there are when the table holds only the first 500', () => {
    const regions = Array.from({ length: REPORT_HOTSPOTS + 2 }, (_, i) => ({
      id: `r${i}`,
      file: `src/f${i}.ts`,
      name: `f${i}`,
      qualifiedName: `f${i}`,
      state: 'agent' as const,
      agentShare: 1,
      weight: 1,
      retrievability: 0,
      loc: 3,
      agentLines: 3,
      highConfidenceAgentLines: 3,
      startLine: 1,
      agents: [],
    }));
    const data = reportData(
      {
        regions,
        status: {
          at: NOW,
          coverage: 0,
          baseline: null,
          agentShare: 1,
          highConfidenceShare: 1,
          weeklyChange: null,
          streakDays: 0,
          regions: { agent: regions.length, mixed: 0, human: 0 },
        },
        history: [],
        repoName: 'x/y',
      } as unknown as Gathered,
      [],
    );
    expect(data.hotspots).toHaveLength(REPORT_HOTSPOTS);
    expect(data.hotspotTotal).toBe(REPORT_HOTSPOTS + 2);
    // Ties in debt keep a byte-stable order.
    expect(data.hotspots[0]?.file).toBe('src/f0.ts');
    expect(data.hotspots[1]?.file).toBe('src/f1.ts');
    expect(data.agents).toEqual([{ agent: 'unknown-agent', lines: 3 * regions.length }]);
  });

  it('opens the report with --open through the injected opener, never a shell', async () => {
    const opened: string[] = [];
    const run = await naur(['report', '--open'], { open: async (p) => void opened.push(p) });
    expect(run.exitCode).toBe(0);
    // naur uses git's canonical path (macOS: /private/var; Windows: the long name, not RUNNER~1).
    expect(opened).toEqual([join(realpathSync.native(repo), '.naur', 'cache', 'report.html')]);
    expect(openerFor('win32', 'C:\\r.html')).toEqual({
      command: 'explorer.exe',
      args: ['C:\\r.html'],
    });
    expect(openerFor('darwin', '/r.html').command).toBe('open');
    expect(openerFor('linux', '/r.html').command).toBe('xdg-open');
  });
});

describe('naur badge', () => {
  it('writes shields.io endpoint JSON and the README line for the GitHub remote', async () => {
    const run = await naur(['badge', '--metric', 'agent-share']);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(JSON.parse(read('.naur/badge.json'))).toEqual({
      schemaVersion: 1,
      label: 'agent-written',
      message: '100%',
      color: 'blue',
    });
    expect(run.stdout).toContain(
      '![agent-written](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fnaur-dev%2Fshop%2Fmain%2F.naur%2Fbadge.json)',
    );
  });

  it('defaults to agent-share, so nothing personal is committed unless asked', async () => {
    const byDefault = JSON.parse((await naur(['badge', '--json'])).stdout);
    expect(byDefault.metric).toBe('agent-share');
    expect(byDefault.badge.label).toBe('agent-written');
  });

  it('team-or-self is self until 3 members share; team needs 3', async () => {
    const run = await naur(['badge', '--metric', 'team-or-self', '--json']);
    const out = JSON.parse(run.stdout);
    expect(out.metric).toBe('self');
    expect(out.badge).toMatchObject({ label: 'understanding', message: '0%', color: 'red' });
    const team = await naur(['badge', '--metric', 'team']);
    expect(team.exitCode).not.toBe(0);
    expect(team.stderr).toMatch(/at least 3 members \(0 so far\)/);
    expect((await naur(['badge', '--metric', 'nope'])).stderr).toMatch(/not one of/);
  });
});

describe('naur card', () => {
  it('writes the SVG card in either theme, naming no file unless asked', async () => {
    for (const theme of ['dark', 'light']) {
      const run = await naur(['card', '--theme', theme, '--out', `.naur/cache/card-${theme}.svg`]);
      expect(run.exitCode, run.stderr).toBe(0);
      const svg = read(`.naur/cache/card-${theme}.svg`);
      expect(svg).toContain('naur-dev/shop');
      expect(svg).toContain('width="1200" height="630"');
      expect(svg).not.toContain('invoice');
    }
    expect(read('.naur/cache/card-dark.svg')).not.toBe(read('.naur/cache/card-light.svg'));
    await naur(['card', '--show-hotspot']);
    expect(read('.naur/cache/card.svg')).toMatch(/least understood: src\/(billing|ui)\//);
    expect((await naur(['card', '--theme', 'blue'])).stderr).toMatch(/light or dark/);
    // A PNG written as .svg (or the other way round) would not open.
    expect((await naur(['card', '--png', '--out', '.naur/cache/c.svg'])).stderr).toMatch(
      /end in .png/,
    );
    expect((await naur(['card', '--out', '.naur/cache/c.png'])).stderr).toMatch(/add --png/);
  });

  it('writes a PNG with resvg, and says how to add resvg when it is missing', async () => {
    const run = await naur(['card', '--png', '--json']);
    expect(run.exitCode, run.stderr).toBe(0);
    const png = readFileSync(join(repo, '.naur', 'cache', 'card.png'));
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    // 1200 px wide (IHDR width).
    expect(png.readUInt32BE(16)).toBe(1200);
    await expect(
      svgToPng('<svg/>', () => Promise.reject(new Error('Cannot find module'))),
    ).rejects.toThrow(/npm install -g @resvg\/resvg-js/);
  });
});

describe('naur team share and team view', () => {
  const teamDir = () => join(repo, '.naur', 'team');
  const ownFile = () => readdirSync(teamDir()).filter((n) => n.endsWith('.json'))[0] as string;
  /** Commits a team file as another person. */
  const commitAs = (email: string, member: string, regions: Record<string, number>) => {
    write(`.naur/team/${member}.json`, JSON.stringify({ schemaVersion: 1, member, regions }));
    git(['add', `.naur/team/${member}.json`]);
    git(['-c', `user.email=${email}`, '-c', 'user.name=X', 'commit', '--quiet', '-m', 'team']);
  };

  it('shares only rounded recall under a random ID, after asking', async () => {
    const declined = await naur(['team', 'share'], { interactive: true, prompt: async () => 'n' });
    expect(declined.stderr).toMatch(/its name is random\. But git will show who committed it/);
    expect(existsSync(teamDir())).toBe(false);
    const silent = await naur(['team', 'share']);
    expect(silent.stderr).toMatch(/--yes/);
    const run = await naur(['team', 'share', '--yes']);
    expect(run.exitCode, run.stderr).toBe(0);
    const name = ownFile();
    expect(name).toMatch(/^[0-9a-f]{16}\.json$/);
    const file = JSON.parse(readFileSync(join(teamDir(), name), 'utf8'));
    expect(TeamFileSchema.parse(file)).toEqual(file);
    expect(JSON.stringify(file)).not.toMatch(/example|Me|computeTotals|2026/);
    // The same ID next time (kept in the personal data folder), never derived from the email.
    await naur(['team', 'share', '--yes']);
    expect(readdirSync(teamDir())).toEqual([name]);
  });

  it('counts people by who committed their file: hand-made files do not add members', async () => {
    const own = JSON.parse(readFileSync(join(teamDir(), ownFile()), 'utf8'));
    const all = (r: number) => Object.fromEntries(Object.keys(own.regions).map((id) => [id, r]));
    // Two more files, not committed: the current user's, so still one person.
    write(
      '.naur/team/aaaaaaaaaaaaaaaa.json',
      JSON.stringify({ schemaVersion: 1, member: 'aaaaaaaaaaaaaaaa', regions: all(0.9) }),
    );
    write(
      '.naur/team/bbbbbbbbbbbbbbbb.json',
      JSON.stringify({ schemaVersion: 1, member: 'bbbbbbbbbbbbbbbb', regions: all(0.9) }),
    );
    const one = await naur(['team', 'view']);
    expect(one.stdout).toContain('People who shared        1');
    expect(one.stdout).toMatch(/once 3 people have shared/);
    // Below 3 people, a folder or a file would show one person's numbers.
    const path = await naur(['team', 'view', '--path', 'src/ui']);
    expect(path.exitCode).not.toBe(0);
    expect(path.stderr).toMatch(/at least 3 people \(1 so far\)/);
    rmSync(join(teamDir(), 'aaaaaaaaaaaaaaaa.json'));
    rmSync(join(teamDir(), 'bbbbbbbbbbbbbbbb.json'));
  });

  it('shows folders once 3 people have shared; never anything per person', async () => {
    const own = JSON.parse(readFileSync(join(teamDir(), ownFile()), 'utf8'));
    const all = (r: number) => Object.fromEntries(Object.keys(own.regions).map((id) => [id, r]));
    commitAs('ana@example.com', 'aaaaaaaaaaaaaaaa', all(0.9));
    commitAs('bo@example.com', 'bbbbbbbbbbbbbbbb', all(0.9));
    // Bo's second machine: the same person, counted once.
    commitAs('bo@example.com', 'cccccccccccccccc', all(0.2));
    write('.naur/team/broken.json', '{');
    const three = await naur(['team', 'view', '--json']);
    const view = JSON.parse(three.stdout);
    expect(view.members).toBe(3);
    expect(view.byDirectoryShown).toBe(true);
    expect(view.total).toMatchObject({ team: 1, twoPerson: 1 });
    expect(view.directories.map((d: { path: string }) => d.path)).toEqual([
      'src/billing',
      'src/ui',
    ]);
    expect(three.stderr).toMatch(/skipped \.naur\/team\/broken\.json/);
    expect(three.stdout).not.toMatch(/example\.com/);
    const text = (await naur(['team', 'view', '--path', 'src/ui'])).stdout;
    expect(text).toContain('src/ui');
    expect(text).not.toContain('src/billing');
    // The report shows the same team numbers; the badge can now use them.
    await naur(['report']);
    expect(read('.naur/cache/report.html')).toContain('of 3 members');
    const badge = JSON.parse((await naur(['badge', '--metric', 'team', '--json'])).stdout);
    expect(badge.badge).toMatchObject({ label: 'team understanding', message: '100%' });
  });

  it('prints the view as text', () => {
    const text = renderTeamView(
      {
        members: 3,
        byDirectoryShown: true,
        total: { team: 0.5, twoPerson: 0.25, regions: 2 },
        directories: [{ path: 'src', team: 0.5, twoPerson: 0.25, regions: 2 }],
      },
      '',
    );
    expect(text).toContain('Team coverage            50%');
    expect(text).toContain('  src      50%         25%');
  });
});

describe('writing files (CLAUDE.md rule 1)', () => {
  const write1 = (out: string | undefined, fallback = '.naur/cache/x.txt', cwd = repo) =>
    writeNaurFile({ root: repo, cwd, out, fallback, data: 'x' });

  it('writes outside the repository or under .naur/cache with --out, nowhere else', async () => {
    await expect(write1(undefined)).resolves.toBe(join(repo, '.naur/cache/x.txt'));
    await expect(write1('../out.html')).resolves.toBe(join(work, 'out.html'));
    await expect(write1('.naur/cache/r.html')).resolves.toBe(join(repo, '.naur/cache/r.html'));
    await expect(write1('../.naur/cache/a.html', undefined, join(repo, 'src'))).resolves.toBe(
      join(repo, '.naur', 'cache', 'a.html'),
    );
    for (const bad of [
      'README.md',
      '.naurx/a',
      '..cache/r.html',
      '.naur/config.toml',
      '.naur/badge.json',
    ]) {
      await expect(write1(bad), bad).rejects.toThrow(/writes only under \.naur/);
    }
    expect(existsSync(join(repo, '..cache'))).toBe(false);
    const refused = await naur(['report', '--out', 'src/report.html']);
    expect(refused.exitCode).not.toBe(0);
    expect(existsSync(join(repo, 'src', 'report.html'))).toBe(false);
  });

  it('never follows a link committed in .naur to a file elsewhere', async () => {
    const victim = join(work, 'victim.txt');
    writeFileSync(victim, 'precious');
    // A folder link (a junction on Windows, which needs no special rights).
    const outsideDir = join(work, 'outside-dir');
    mkdirSync(outsideDir, { recursive: true });
    const linkedTeam = join(repo, '.naur', 'linked');
    symlinkSync(outsideDir, linkedTeam, 'junction');
    await expect(write1(undefined, '.naur/linked/badge.json')).rejects.toThrow(
      /outside the repository's \.naur/,
    );
    expect(readdirSync(outsideDir)).toEqual([]);
    // A file link, where the system allows one.
    const linkedFile = join(repo, '.naur', 'badge-link.json');
    let fileLink = true;
    try {
      symlinkSync(victim, linkedFile, 'file');
    } catch {
      fileLink = false; // Windows without developer mode
    }
    if (fileLink) {
      await expect(write1(undefined, '.naur/badge-link.json')).rejects.toThrow();
      expect(readFileSync(victim, 'utf8')).toBe('precious');
    }
  });
});

describe('helpers', () => {
  it('read owner and repository from remote URLs, never a token', () => {
    for (const url of [
      'https://github.com/naur-dev/naur.git',
      'git@github.com:naur-dev/naur.git',
      'ssh://git@github.com/naur-dev/naur',
      'https://x-access-token:SECRET@github.com/naur-dev/naur.git',
    ]) {
      expect(githubRepo(url), url).toEqual({ owner: 'naur-dev', repo: 'naur' });
    }
    expect(githubRepo('https://gitlab.com/a/b.git')).toBeUndefined();
    expect(githubRepo('https://github.com/a/b/c')).toBeUndefined();
    expect(remoteName('https://gitlab.com/group/sub/b.git')).toBe('sub/b');
    expect(remoteName('https://oauth2:SECRET@git.example.com/repo.git')).toBeUndefined();
    expect(remoteName('git@host.example:team/app.git')).toBe('team/app');
    expect(remoteName(undefined)).toBeUndefined();
    expect(parseRemote('not a url')).toBeUndefined();
    expect(JSON.stringify(parseRemote('https://u:SECRET@h.example/a/b'))).not.toContain('SECRET');
  });

  it('sort by code unit, the same in every locale', () => {
    expect(['b', 'B', 'a', 'ä'].sort(byCodeUnit)).toEqual(['B', 'a', 'b', 'ä']);
    expect(isInside('/r', '/r/.naur/x')).toBe(true);
    expect(isInside('/r', '/r')).toBe(false);
    expect(isInside('/r', '/r/..x')).toBe(true);
    expect(isInside('/r', '/other')).toBe(false);
  });

  it('opens a file with the system opener and no shell', async () => {
    expect(openerFor('win32', 'C:\\r.html')).toEqual({
      command: 'explorer.exe',
      args: ['C:\\r.html'],
    });
    expect(openerFor('darwin', '/r.html').command).toBe('open');
    expect(openerFor('linux', '/r.html').command).toBe('xdg-open');
    const started: unknown[][] = [];
    const fake = ((...args: unknown[]) => {
      started.push(args);
      const child = new EventEmitter() as EventEmitter & { unref(): void };
      child.unref = () => {};
      queueMicrotask(() => child.emit('spawn'));
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    await openWithSystem('/tmp/r.html', fake, 'linux');
    expect(started[0]?.[0]).toBe('xdg-open');
    expect(started[0]?.[1]).toEqual(['/tmp/r.html']);
    expect(started[0]?.[2]).not.toHaveProperty('shell');
  });
});
