// Phase 6 commands end to end on small real git repositories: status (text, --json, --min,
// --path, exit codes, snapshots, cards), init, doctor and config. Every folder an agent adapter
// or the data folder could read is redirected to a temporary folder, so the user's own agent
// logs and learning data are never touched.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dataDir, repoDataDir, repoId, retrievability } from '@naur/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { exitCodeFor } from '../errors.ts';
import { ExitCode } from '../exit-codes.ts';
import type { CliIo } from '../io.ts';
import { createProgram } from '../program.ts';
import { renderStatus, type StatusReport, streakDays, weeklyChange } from './status.ts';

// Each status run starts git several times; under a loaded test run that can take seconds.
vi.setConfig({ testTimeout: 60_000 });

const work = mkdtempSync(join(tmpdir(), 'naur-phase6-'));
const home = join(work, 'home');
const repo = join(work, 'repo');
const NOW = '2026-11-30T12:00:00.000Z';
const EMAIL = 'me@example.com';

const gitEnv = (date: string, email = EMAIL) => ({
  ...process.env,
  GIT_AUTHOR_DATE: date,
  GIT_COMMITTER_DATE: date,
  GIT_AUTHOR_NAME: 'Me',
  GIT_AUTHOR_EMAIL: email,
  GIT_COMMITTER_NAME: 'Me',
  GIT_COMMITTER_EMAIL: email,
});
const git = (cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env) =>
  execFileSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8' });

function write(root: string, file: string, text: string) {
  mkdirSync(join(root, file, '..'), { recursive: true });
  writeFileSync(join(root, file), text);
}

const INVOICE = `export function computeTotals(items: number[]): number {
  let total = 0;
  for (const item of items) {
    total += item;
  }
  return applyVat(total);
}

export function applyVat(amount: number): number {
  const rate = 0.2;
  const vat = amount * rate;
  return amount + vat;
}
`;

const DATE = `export function parseRange(text: string): [number, number] {
  const [a, b] = text.split('-');
  const start = Number(a);
  return [start, Number(b)];
}
`;

const DATE_TEST = `import { parseRange } from './date';
test('range', () => {
  expect(parseRange('1-2')).toEqual([1, 2]);
});
`;

function makeRepo(root: string) {
  mkdirSync(root, { recursive: true });
  git(root, ['init', '--quiet', '-b', 'main']);
  git(root, ['config', 'user.email', EMAIL]);
  git(root, ['config', 'user.name', 'Me']);
  write(root, 'src/util/date.ts', DATE);
  write(root, 'src/util/date.test.ts', DATE_TEST);
  git(root, ['add', '.']);
  git(root, ['commit', '--quiet', '-m', 'Add date helpers'], gitEnv('2026-11-10T12:00:00Z'));
  write(root, 'src/billing/invoice.ts', INVOICE);
  git(root, ['add', '.']);
  git(
    root,
    ['commit', '--quiet', '-m', 'Add invoices\n\nCo-Authored-By: Claude <noreply@anthropic.com>'],
    gitEnv('2026-11-20T12:00:00Z'),
  );
}

beforeAll(() => {
  mkdirSync(home, { recursive: true });
  // Everything an adapter or the data folder could read, redirected.
  for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_DATA_HOME']) {
    vi.stubEnv(name, home);
  }
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, '.claude'));
  vi.stubEnv('CODEX_HOME', join(home, '.codex'));
  vi.stubEnv('COPILOT_HOME', join(home, '.copilot'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(home, 'gitconfig'));
  vi.stubEnv('NAUR_NOW', NOW);
  makeRepo(repo);
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(work, { recursive: true, force: true });
});

interface Run {
  stdout: string;
  stderr: string;
  exitCode: number;
}

async function naur(args: string[], extra: Partial<CliIo> = {}, cwd = repo): Promise<Run> {
  let stdout = '';
  let stderr = '';
  const io: CliIo = {
    cwd,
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
    const code = (error as { code?: string }).code?.startsWith('commander.')
      ? (error as { exitCode: number }).exitCode
      : exitCodeFor(error);
    return { stdout, stderr: `${stderr}${String(error)}`, exitCode: code };
  }
}

function personalDir(root: string): string {
  const first = git(root, ['rev-list', '--max-parents=0', 'HEAD']).trim();
  return repoDataDir(repoId(first, undefined), {
    platform: process.platform,
    env: process.env,
    home,
  });
}

describe('naur status', () => {
  it('measures coverage, baseline, agent share and hotspots', async () => {
    const run = await naur(['status', '--json']);
    expect(run.exitCode).toBe(0);
    const report = JSON.parse(run.stdout) as StatusReport;
    expect(report.at).toBe(NOW);
    expect(report.regions).toEqual({ agent: 2, mixed: 0, human: 1 });
    expect(report.agents).toEqual(['claude-code']);
    expect(report.files).toEqual({ source: 2, test: 1 });
    // No cards yet: nothing agent-written is understood.
    expect(report.coverage).toBe(0);
    // parseRange: written by the user 20 days ago, prior stability 30 days.
    expect(report.baseline).toBeCloseTo(retrievability(20, 30), 6);
    // invoice.ts: 7 + 5 = 12 agent lines of 12 + 5 = 17 region lines.
    expect(report.agentShare).toBeCloseTo(12 / 17, 6);
    // Every region changed once in 90 days (p95 1 → churn 1); neither invoice function has tests.
    // applyVat: 5 lines, one caller (computeTotals), the most in the repo → fan-in 1:
    //   log2(6) × (1 + 1) × (1 + 0.5) × (1 + 0.5) = 2.584963 × 4.5 = 11.632333
    // computeTotals: 7 lines, no callers → fan-in 0:
    //   log2(8) × 2 × 1 × 1.5 = 3 × 3 = 9
    expect(report.hotspots.map((h) => h.qualifiedName)).toEqual(['applyVat', 'computeTotals']);
    expect(report.hotspots[0]?.weight).toBeCloseTo(11.632333, 5);
    expect(report.hotspots[1]?.weight).toBe(9);
    expect(report.directories.map((d) => d.path)).toEqual(['src/billing', 'src/util']);
  });

  it('gives byte-identical --json for the same input, cold or warm', async () => {
    rmSync(join(repo, '.naur', 'cache'), { recursive: true, force: true });
    const cold = await naur(['status', '--json']);
    const warm = await naur(['status', '--json']);
    rmSync(join(repo, '.naur', 'cache'), { recursive: true, force: true });
    const again = await naur(['status', '--json']);
    expect(cold.exitCode).toBe(0);
    expect(warm.stdout).toBe(cold.stdout);
    expect(again.stdout).toBe(cold.stdout);
  });

  it('prints the text view of section 15.1', async () => {
    const run = await naur(['status']);
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('naur  understanding coverage');
    expect(run.stdout).toMatch(/Understanding coverage {3}0%/);
    expect(run.stdout).toContain('attribution confidence: high for');
    expect(run.stdout).toMatch(
      / 1 {2}src\/billing\/invoice\.ts {3}applyVat {8}w=11\.6 {2}agent 100% {2}R=0\.00/,
    );
    expect(run.stdout).toContain('Run "naur drill" for a 5-minute session.');
  });

  it('uses review cards for retrievability', async () => {
    const dir = personalDir(repo);
    const report = JSON.parse((await naur(['status', '--json'])).stdout) as StatusReport;
    const top = report.hotspots[0];
    mkdirSync(dir, { recursive: true });
    const card = {
      schemaVersion: 1,
      regionId: top?.id,
      stability: 10,
      lastReview: '2026-11-20T12:00:00.000Z',
      reps: 1,
      lapses: 0,
      source: 'review',
    };
    writeFileSync(join(dir, 'cards.jsonl'), `${JSON.stringify(card)}\n`);
    const after = JSON.parse((await naur(['status', '--json'])).stdout) as StatusReport;
    expect(after.coverage).toBeGreaterThan(0);
    expect(after.hotspots.find((h) => h.id === top?.id)?.retrievability).toBeCloseTo(
      retrievability(10, 10),
      6,
    );
    rmSync(join(dir, 'cards.jsonl'));
  });

  it('appends a coverage snapshot at most once an hour', async () => {
    const file = join(personalDir(repo), 'coverage.jsonl');
    rmSync(file, { force: true });
    await naur(['status']);
    await naur(['status']);
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(1);
    await naur(['status'], { env: { ...process.env, NAUR_NOW: '2026-11-30T13:30:00Z' } });
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(2);
    // --path views are not repository snapshots.
    await naur(['status', '--path', 'src/util'], {
      env: { ...process.env, NAUR_NOW: '2026-11-30T16:00:00Z' },
    });
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(2);
  });

  it('exits 3 below --min and 0 at or above it', async () => {
    expect((await naur(['status', '--min', '50'])).exitCode).toBe(ExitCode.CoverageBelowMin);
    expect((await naur(['status', '--min', '0'])).exitCode).toBe(0);
    expect((await naur(['status', '--min', 'lots'])).exitCode).toBe(ExitCode.InvalidConfiguration);
  });

  it('restricts the numbers to --path', async () => {
    const run = await naur(['status', '--json', '--path', 'src/util']);
    const report = JSON.parse(run.stdout) as StatusReport;
    expect(report.path).toBe('src/util');
    expect(report.coverage).toBeNull();
    expect(report.regions).toEqual({ agent: 0, mixed: 0, human: 1 });
    const text = await naur(['status', '--path', 'src/util']);
    expect(text.stdout).toContain('n/a   (no agent-written code found)');
    // --min with no agent-written code passes, but says it checked nothing.
    const gate = await naur(['status', '--min', '50', '--path', 'src/util']);
    expect(gate.exitCode).toBe(0);
    expect(gate.stderr).toContain('--min 50% not checked: no agent-written code was found');
    expect((await naur(['status', '--path', '../elsewhere'])).exitCode).toBe(
      ExitCode.InvalidConfiguration,
    );
  });

  it('exits 5 when there is nothing to measure and 4 outside a repository', async () => {
    const empty = join(work, 'empty');
    mkdirSync(empty);
    git(empty, ['init', '--quiet']);
    write(empty, 'README.md', '# nothing here\n');
    expect((await naur(['status'], {}, empty)).exitCode).toBe(ExitCode.NothingToMeasure);
    expect((await naur(['status', '--path', 'docs'])).exitCode).toBe(ExitCode.NothingToMeasure);
    const plain = join(work, 'plain');
    mkdirSync(plain);
    expect((await naur(['status'], {}, plain)).exitCode).toBe(ExitCode.NotAGitRepository);
  });

  it('rejects an unreadable NAUR_NOW', async () => {
    const run = await naur(['status'], { env: { ...process.env, NAUR_NOW: 'yesterday' } });
    expect(run.exitCode).toBe(ExitCode.InvalidConfiguration);
  });
});

describe('status helpers', () => {
  const session = (endedAt: string, completed = true) => ({
    schemaVersion: 1 as const,
    startedAt: endedAt,
    endedAt,
    drills: 3,
    completed,
  });
  const local = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).toISOString();

  it('counts a streak of days ending today or yesterday', () => {
    const now = new Date(2026, 10, 30, 18);
    const sessions = [
      session(local(2026, 11, 28)),
      session(local(2026, 11, 29)),
      session(local(2026, 11, 29, 20)),
    ];
    expect(streakDays(sessions, now)).toBe(2); // yesterday and the day before; today not yet
    expect(streakDays([...sessions, session(local(2026, 11, 30))], now)).toBe(3);
    expect(streakDays([session(local(2026, 11, 27))], now)).toBe(0);
    expect(streakDays([session(local(2026, 11, 30), false)], now)).toBe(0);
  });

  it('compares with the latest snapshot at least a week old', () => {
    const snap = (
      at: string,
      coverage: number | null,
      curve: 'fsrs-4.5' | 'fsrs-6' = 'fsrs-6',
    ) => ({
      schemaVersion: 2 as const,
      at,
      curve,
      coverage,
      baseline: null,
      agentShare: 0,
      highConfidenceShare: 0,
      regions: { agent: 0, mixed: 0, human: 0 },
    });
    const now = new Date('2026-11-30T12:00:00Z');
    const snapshots = [
      snap('2026-11-10T00:00:00Z', 0.2),
      snap('2026-11-22T00:00:00Z', 0.44),
      snap('2026-11-29T00:00:00Z', 0.9),
    ];
    expect(weeklyChange(snapshots, now, 0.41)).toBeCloseTo(-0.03, 12);
    expect(weeklyChange(snapshots.slice(2), now, 0.41)).toBeNull();
    expect(weeklyChange(snapshots, now, null)).toBeNull();
    // A snapshot made with the old forgetting curve is not compared (Phase 9 changed it).
    expect(weeklyChange([snap('2026-11-22T00:00:00Z', 0.44, 'fsrs-4.5')], now, 0.41)).toBeNull();
  });

  it('renders the weekly change and streak', () => {
    const report: StatusReport = {
      schemaVersion: 1,
      at: NOW,
      path: null,
      coverage: 0.41,
      baseline: 0.78,
      agentShare: 0.63,
      highConfidenceShare: 0.81,
      weeklyChange: -0.03,
      streakDays: 6,
      regions: { agent: 1, mixed: 0, human: 1 },
      agents: [],
      files: { source: 1, test: 0 },
      hotspots: [],
      directories: [],
    };
    const text = renderStatus(report, 5);
    expect(text).toContain('  Understanding coverage   41%   (-3% this week)\n');
    expect(text).toContain('  Human baseline           78%\n');
    expect(text).toContain(
      '  Agent share of code      63%   attribution confidence: high for 81% of agent lines\n',
    );
    expect(text).toContain('  Streak                   6 days\n');
  });
});

describe('naur init', () => {
  const fresh = () => {
    const root = mkdtempSync(join(work, 'init-'));
    makeRepo(root);
    return root;
  };

  it('refuses to write without a terminal or --yes (exit 2)', async () => {
    const root = fresh();
    const run = await naur(['init'], {}, root);
    expect(run.exitCode).toBe(ExitCode.InvalidConfiguration);
    expect(run.stderr).toContain('--yes');
    expect(existsSync(join(root, '.naur', 'config.toml'))).toBe(false);
    expect(existsSync(join(root, '.gitignore'))).toBe(false);
  });

  it('writes nothing when the user says no, and both files on yes', async () => {
    const root = fresh();
    const no = await naur(['init'], { interactive: true, prompt: async () => 'n' }, root);
    expect(no.exitCode).toBe(0);
    expect(existsSync(join(root, '.naur', 'config.toml'))).toBe(false);
    const questions: string[] = [];
    const yes = await naur(
      ['init'],
      {
        interactive: true,
        prompt: async (q) => {
          questions.push(q);
          return 'y';
        },
      },
      root,
    );
    expect(yes.exitCode).toBe(0);
    expect(questions).toHaveLength(1);
    expect(yes.stdout).toContain('Languages     ts');
    const config = readFileSync(join(root, '.naur', 'config.toml'), 'utf8');
    expect(config).toContain('languages = [ "ts" ]');
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toContain('.naur/cache/');
  });

  it('with --yes keeps an existing config and an existing ignore entry', async () => {
    const root = fresh();
    write(root, '.naur/config.toml', 'schema_version = 1\n# mine\n');
    write(root, '.gitignore', 'node_modules/\n');
    const run = await naur(['init', '--yes', '--json'], {}, root);
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout).written).toEqual(['.gitignore']);
    expect(readFileSync(join(root, '.naur', 'config.toml'), 'utf8')).toBe(
      'schema_version = 1\n# mine\n',
    );
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe(
      'node_modules/\n# naur caches (regenerated as needed)\n.naur/cache/\n',
    );
    const again = await naur(['init', '--yes', '--json'], {}, root);
    expect(JSON.parse(again.stdout).written).toEqual([]);
  });
});

describe('naur doctor', () => {
  it('reports sources, confidence, tests and problems; --fix adds the ignore entry', async () => {
    const root = mkdtempSync(join(work, 'doctor-'));
    makeRepo(root);
    const before = await naur(['doctor', '--json'], {}, root);
    expect(before.exitCode).toBe(0);
    const report = JSON.parse(before.stdout);
    expect(report.cacheIgnored).toBe(false);
    expect(report.config.state).toBe('missing');
    expect(report.sources.trailers.enabled).toBe(true);
    expect(report.attribution.bySource.trailer).toBe(12);
    expect(report.sources.sessionLogs.agents.map((a: { agent: string }) => a.agent)).toContain(
      'claude-code',
    );
    expect(report.problems.join('\n')).toMatch(/doctor --fix/);
    const fixed = await naur(['doctor', '--fix'], {}, root);
    expect(fixed.stdout).toContain('Fixed: Added .naur/cache/ to .gitignore.');
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toContain('.naur/cache/');
    const after = JSON.parse((await naur(['doctor', '--json'], {}, root)).stdout);
    expect(after.cacheIgnored).toBe(true);
  });

  it('exits 2 for an invalid config but still reports', async () => {
    const root = mkdtempSync(join(work, 'doctor-bad-'));
    makeRepo(root);
    write(root, '.naur/config.toml', 'schema_version = 1\n[scan]\nmin_region_loc = "x"\n');
    const run = await naur(['doctor'], {}, root);
    expect(run.exitCode).toBe(ExitCode.InvalidConfiguration);
    expect(run.stdout).toContain('Problems');
  });

  it('finds the data folder under the redirected home', () => {
    expect(
      personalDir(repo).startsWith(dataDir({ platform: process.platform, env: process.env, home })),
    ).toBe(true);
  });
});

describe('naur config', () => {
  it('gets and sets settings, validating them', async () => {
    const root = mkdtempSync(join(work, 'config-'));
    makeRepo(root);
    expect((await naur(['config', 'get', 'scan.min_region_loc'], {}, root)).stdout).toBe('3\n');
    expect((await naur(['config', 'set', 'scan.min_region_loc', '5'], {}, root)).exitCode).toBe(0);
    expect((await naur(['config', 'get', 'scan.min_region_loc'], {}, root)).stdout).toBe('5\n');
    await naur(['config', 'set', 'scan.languages', 'ts,python'], {}, root);
    expect((await naur(['config', 'get', 'scan.languages', '--json'], {}, root)).stdout).toBe(
      '["ts","python"]\n',
    );
    expect((await naur(['config', 'set', 'scan.min_region_loc', 'many'], {}, root)).exitCode).toBe(
      ExitCode.InvalidConfiguration,
    );
    expect((await naur(['config', 'set', 'scan.nope', '1'], {}, root)).exitCode).toBe(
      ExitCode.InvalidConfiguration,
    );
    // Phase 10: the default engine is "auto" (the most private one available).
    expect((await naur(['config', 'get', 'ai.provider'], {}, root)).stdout).toBe('auto\n');
    // Object prototype keys are not settings.
    expect((await naur(['config', 'get', 'constructor'], {}, root)).exitCode).toBe(
      ExitCode.InvalidConfiguration,
    );
    expect((await naur(['config', 'get', 'scan.toString'], {}, root)).exitCode).toBe(
      ExitCode.InvalidConfiguration,
    );
    expect((await naur(['config', 'get'], {}, root)).stdout).toContain('min_region_loc = 5');
  });
});
