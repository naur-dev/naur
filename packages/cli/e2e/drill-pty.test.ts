// Phase 9 acceptance (spec section 22): an end-to-end test drives a full session through a
// pseudo-terminal and checks the reviews and coverage change recorded.
//
// The built CLI runs `naur drill` in a real pseudo-terminal (node-pty) at 80×24, in a small
// repository of agent-written TypeScript with no tests, so its drills are unverified spot-the-
// bug drills and call-path drills (no toolchain needed). A headless terminal emulator keeps the
// screen as a user would see it. The test answers by keystrokes: for spot the bug it finds the
// planted line by comparing the code on screen with the file, so it can answer right and wrong
// on purpose. Requires `pnpm -w build` first.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import xterm from '@xterm/headless';
import { spawn } from 'node-pty';
import { afterAll, describe, expect, it } from 'vitest';

const bin = resolve(import.meta.dirname, '../dist/bin/naur.mjs');

/**
 * On macOS node-pty starts programs through `spawn-helper`, shipped in its prebuilt folder.
 * Installed by pnpm, that file is not executable, and every spawn fails with "posix_spawnp
 * failed" (Linux builds node-pty from source; Windows does not use the helper). Mark it
 * executable before the tests run. Test setup only: naur itself never uses node-pty.
 */
function makeSpawnHelperExecutable() {
  if (process.platform === 'win32') return;
  const root = resolve(dirname(createRequire(import.meta.url).resolve('node-pty')), '..');
  for (const dir of [`prebuilds/${process.platform}-${process.arch}`, 'build/Release']) {
    const helper = join(root, dir, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}
makeSpawnHelperExecutable();
const work = mkdtempSync(join(realpathSync(tmpdir()), 'naur-drill-'));
const home = join(work, 'home');
const repo = join(work, 'shop');
// Windows may hold a file of a just-ended process for a moment: retry the removal.
afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }));

const CART = `export function priceOf(qty: number, unit: number): number {
  if (qty <= 0) {
    return 0;
  }
  return qty * unit;
}

export function discount(total: number, rate: number): number {
  const off = total * rate;
  if (off > 100) {
    return total - 100;
  }
  return total - off;
}

export function checkout(qty: number, unit: number): number {
  const total = priceOf(qty, unit);
  return discount(total, 0.1);
}

export function refund(qty: number): number {
  const amount = priceOf(qty, 5);
  return amount + 1;
}
`;

const env: Record<string, string> = {
  ...(process.env as Record<string, string>),
  HOME: home,
  USERPROFILE: home,
  LOCALAPPDATA: home,
  APPDATA: home,
  XDG_DATA_HOME: home,
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  CODEX_HOME: join(home, '.codex'),
  COPILOT_HOME: join(home, '.copilot'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(work, 'no-gitconfig'),
  FORCE_COLOR: '1',
};
delete env.NO_COLOR;
delete env.CI;

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-C', repo, '-c', 'user.email=me@example.com', '-c', 'user.name=Me', ...args],
    {
      encoding: 'utf8',
      env,
    },
  );

function makeRepo() {
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(repo, 'src', 'cart.ts'), CART);
  git('init', '--quiet');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Add cart\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
}

/** Every file called `name` under `dir`. */
function find(dir: string, name: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return find(path, name);
    return entry === name ? [path] : [];
  });
}
const jsonl = (path: string | undefined) =>
  path
    ? readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

describe('naur drill in a terminal', () => {
  it('runs a full session by keystrokes and records reviews and the coverage change', async () => {
    expect(existsSync(bin), 'run pnpm -w build first').toBe(true);
    makeRepo();
    const before = JSON.parse(
      execFileSync(process.execPath, [bin, 'status', '--json'], {
        cwd: repo,
        env,
        encoding: 'utf8',
      }),
    );
    expect(before.coverage).toBe(0);

    const term = new xterm.Terminal({ cols: 80, rows: 24, allowProposedApi: true });
    const pty = spawn(process.execPath, [bin, 'drill'], {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: repo,
      env,
    });
    let exitCode: number | undefined;
    pty.onExit(({ exitCode: code }) => {
      exitCode = code;
    });
    pty.onData((data) => term.write(data));
    const screen = () => {
      const buffer = term.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < term.rows; i++) {
        lines.push(buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? '');
      }
      return lines;
    };
    const waitFor = async (test: (text: string) => boolean, what: string) => {
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        if (test(screen().join('\n'))) return screen();
        if (exitCode !== undefined) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`timed out waiting for ${what}; screen:\n${screen().join('\n')}`);
    };
    const press = (keys: string) => pty.write(keys);

    const start = await waitFor((t) => t.includes('enter start'), 'the start screen');
    expect(start.join('\n')).toContain('5-minute session');
    expect(start.join('\n')).toContain('new from agent-written code');
    expect(Math.max(...start.map((l) => l.trimEnd().length))).toBeLessThanOrEqual(80);
    press('\r');

    const file = CART.split('\n');
    const answers: { type: string; right: boolean }[] = [];
    for (let n = 0; n < 12; n++) {
      const lines = await waitFor(
        (t) => t.includes('naur drill ·') || t.includes('session complete'),
        'a drill or the end screen',
      );
      const text = lines.join('\n');
      if (text.includes('session complete')) break;
      for (const line of lines) expect(line.trimEnd().length).toBeLessThanOrEqual(80);
      if (text.includes('spot the bug')) {
        // Code rows: "   17  code" or " ▸ 17  code". The planted line differs from the file.
        const shown = lines
          .map((l) => /^ [▸ ] +(\d+) {2}(.*)$/.exec(l))
          .filter((m): m is RegExpExecArray => m !== null)
          .map((m) => ({ line: Number(m[1]), code: (m[2] as string).trimEnd() }));
        const bug = shown.find(({ line, code }) => {
          const real = (file[line - 1] ?? '').trimEnd();
          return code.endsWith('…') ? !real.startsWith(code.slice(0, -1)) : code !== real;
        });
        expect(bug, `no planted line found in:\n${text}`).toBeDefined();
        const first = shown[0]?.line as number;
        // The first spot-the-bug drill is answered right, the next ones wrong.
        const right = !answers.some((a) => a.type === 'spot-bug');
        const target = right
          ? (bug?.line as number)
          : (shown.find((s) => Math.abs(s.line - (bug?.line as number)) > 1)?.line as number);
        for (let i = first; i < target; i++) press('\u001B[B');
        await new Promise((r) => setTimeout(r, 100));
        press('\r');
        const feedback = await waitFor(
          (t) => t.includes('✓ Right') || t.includes('✗ Not this time'),
          'feedback',
        );
        expect(feedback.join('\n')).toContain(right ? '✓ Right' : '✗ Not this time');
        expect(feedback.join('\n')).toContain('next review');
        answers.push({ type: 'spot-bug', right });
      } else {
        // A call-path or predict-output drill: answer the first option.
        press('1');
        await new Promise((r) => setTimeout(r, 100));
        press('\r');
        await waitFor((t) => /Right|Partly right|Not this time/.test(t), 'feedback');
        answers.push({ type: 'other', right: false });
      }
      press('\r');
    }

    const end = await waitFor((t) => t.includes('session complete'), 'the end screen');
    const endText = end.join('\n');
    expect(endText).toMatch(/Coverage\s+0\.0% → \d+\.\d% +\+\d+\.\d% today/);
    expect(endText).toMatch(/Streak\s+1 day/);
    press('\r');
    const deadline = Date.now() + 10_000;
    while (exitCode === undefined && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 50));
    expect(exitCode).toBe(0);

    // What was recorded, in the data folder (never in the repository).
    expect(answers.length).toBeGreaterThanOrEqual(2);
    expect(answers.filter((a) => a.type === 'spot-bug').length).toBeGreaterThanOrEqual(2);
    const reviews = jsonl(find(home, 'reviews.jsonl')[0]);
    expect(reviews).toHaveLength(answers.length);
    const spots = reviews.filter((r) => r.drillType === 'spot-bug');
    expect(spots[0]).toMatchObject({ correct: true, usedHint: false });
    expect(spots[0].rating).toBeGreaterThanOrEqual(3);
    expect(spots[1]).toMatchObject({ correct: false, rating: 1 });
    const cards = jsonl(find(home, 'cards.jsonl')[0]);
    expect(cards).toHaveLength(answers.length);
    for (const card of cards) {
      expect(card).toMatchObject({ schemaVersion: 2, source: 'review', reps: 1 });
      expect(card.lineHashes.length).toBeGreaterThan(0);
    }
    const sessions = jsonl(find(home, 'sessions.jsonl')[0]);
    expect(sessions).toEqual([
      expect.objectContaining({ completed: true, drills: answers.length }),
    ]);
    const snapshot = jsonl(find(home, 'coverage.jsonl')[0]).at(-1);
    expect(snapshot).toMatchObject({ schemaVersion: 2, curve: 'fsrs-6' });
    expect(snapshot.coverage).toBeGreaterThan(0);
    expect(find(home, 'active-drill.lock')).toEqual([]);
    // The working tree is untouched: the planted bug was never written to the file.
    expect(git('status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(readFileSync(join(repo, 'src', 'cart.ts'), 'utf8')).toBe(CART);

    // naur status now sees the reviews: coverage went up.
    const after = JSON.parse(
      execFileSync(process.execPath, [bin, 'status', '--json'], {
        cwd: repo,
        env,
        encoding: 'utf8',
      }),
    );
    expect(after.coverage).toBeGreaterThan(0);
    expect(after.coverage).toBeCloseTo(snapshot.coverage, 2);
    if (exitCode === undefined) pty.kill();

    // The session started naur prepare in the background for the next sessions (section 11).
    await waitForBackgroundPrepare();
  });

  it('runs a typed session with --plain through a pipe, with no escape codes', async () => {
    // A new day's worth of drills: every region already has a card, so ask for one by ID.
    const status = JSON.parse(
      execFileSync(process.execPath, [bin, 'status', '--json'], {
        cwd: repo,
        env,
        encoding: 'utf8',
      }),
    );
    const id = status.hotspots[0].id as string;
    const out = execFileSync(process.execPath, [bin, 'drill', '--plain', '--region', id], {
      cwd: repo,
      env,
      encoding: 'utf8',
      // Start, skip the drill, then the input ends: the session is saved.
      input: '\ns\n',
    });
    expect(out).toContain('Drill 1 of 1');
    expect(out).toContain('Skipped.');
    expect(out).toMatch(/Session (complete|saved)\./);
    expect(out).not.toContain(String.fromCharCode(27));
    await waitForBackgroundPrepare();
  });

  it('shows no colour with --no-color', async () => {
    const status = JSON.parse(
      execFileSync(process.execPath, [bin, 'status', '--json'], {
        cwd: repo,
        env,
        encoding: 'utf8',
      }),
    );
    const id = status.hotspots[0].id as string;
    let raw = '';
    const pty = spawn(process.execPath, [bin, 'drill', '--no-color', '--region', id], {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: repo,
      env,
    });
    let exited = false;
    pty.onExit(() => {
      exited = true;
    });
    pty.onData((data) => {
      raw += data;
    });
    const deadline = Date.now() + 60_000;
    while (!raw.includes('enter start') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(raw).toContain('enter start');
    // Bold, dim and resets are styles, allowed without colour; no colour code may appear:
    // foreground or background, basic, bright, 256-colour or RGB (SGR 30–49, 90–107).
    const sgr = raw.match(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')) ?? [];
    const colours = sgr.filter((code) =>
      code
        .slice(2, -1)
        .split(';')
        .some((p) => /^(3\d|4\d|9[0-7]|10[0-7])$/.test(p)),
    );
    expect(colours).toEqual([]);
    // It is the plain screen: no colour at all, but the same layout.
    expect(raw).toContain('5-minute session');
    pty.write('q');
    await new Promise((r) => setTimeout(r, 300));
    pty.write('\r');
    const end = Date.now() + 10_000;
    while (!exited && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    expect(exited).toBe(true);
    await waitForBackgroundPrepare();
  });
});

/** Waits for the recorded background prepare to finish, so the folder can be removed. */
async function waitForBackgroundPrepare() {
  const [record] = find(home, 'prepare.json');
  expect(record, 'a background prepare was started').toBeDefined();
  const { pid } = JSON.parse(readFileSync(record as string, 'utf8')) as { pid: number };
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const deadline = Date.now() + 120_000;
  while (alive() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  expect(alive()).toBe(false);
}
