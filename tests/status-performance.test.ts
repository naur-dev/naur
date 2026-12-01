// Phase 6 acceptance (spec section 21.2): naur status on a 50,000-line repository takes under
// 10 s cold and under 2 s warm. The budgets are for the standard CI runner, so they are checked
// on Linux; elsewhere set NAUR_PERF=1 to run the test and see the times. The CLI runs as its own
// process (Node start-up and loading every language package are timed too), on a repository
// with 150 commits in the 90-day churn window.
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it, vi } from 'vitest';

const enabled = process.platform === 'linux' || process.env.NAUR_PERF === '1';
const FILES = 250;
const FUNCTIONS_PER_FILE = 18;
const HISTORY_COMMITS = 150;
const BIN = resolve(import.meta.dirname, '../packages/cli/src/bin/naur.ts');

const work = mkdtempSync(join(tmpdir(), 'naur-perf-'));
const repo = join(work, 'repo');
afterAll(() => {
  vi.unstubAllEnvs();
  // NAUR_PERF_KEEP=1 keeps the generated repository, to profile it with naur status --verbose.
  if (process.env.NAUR_PERF_KEEP === '1') console.log(`kept ${work}`);
  else rmSync(work, { recursive: true, force: true });
});

function fn(file: number, i: number, variant: string): string {
  const next = `f${file}_${(i + 1) % FUNCTIONS_PER_FILE}`;
  return [
    `export function f${file}_${i}(input: number[]): number {`,
    `  // ${variant}`,
    '  let total = 0;',
    '  for (const value of input) {',
    '    if (value > 10) {',
    '      total += value * 2;',
    '    } else {',
    `      total -= ${next}([value]) > 0 ? 1 : 0;`,
    '    }',
    '  }',
    '  return total;',
    '}',
  ].join('\n');
}

function source(file: number, variant: string | string[]): string {
  const parts = [`// module ${file}`, `import { helper } from './m${(file + 1) % FILES}';`, ''];
  for (let i = 0; i < FUNCTIONS_PER_FILE; i++) {
    parts.push(fn(file, i, typeof variant === 'string' ? variant : (variant[i] ?? '')), '');
  }
  return `${parts.join('\n')}\n`;
}

function commit(message: string, date: string) {
  execFileSync('git', ['-C', repo, 'add', '-A']);
  execFileSync('git', ['-C', repo, 'commit', '--quiet', '-m', message], {
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
}

function makeRepo(): number {
  mkdirSync(join(repo, 'src'), { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '--quiet', '-b', 'main']);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'me@example.com']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Me']);
  let lines = 0;
  for (let f = 0; f < FILES; f++) {
    const text = source(f, 'first');
    lines += text.split('\n').length - 1;
    writeFileSync(join(repo, 'src', `m${f}.ts`), text);
  }
  commit('Initial modules', '2026-09-15T12:00:00Z');
  // An agent rewrites a third of the modules, then a person edits some again.
  for (let f = 0; f < FILES; f += 3)
    writeFileSync(join(repo, 'src', `m${f}.ts`), source(f, 'agent'));
  commit('Refactor\n\nCo-Authored-By: Claude <noreply@anthropic.com>', '2026-10-20T12:00:00Z');
  for (let f = 0; f < FILES; f += 7)
    writeFileSync(join(repo, 'src', `m${f}.ts`), source(f, 'human'));
  commit('Tidy up', '2026-11-10T12:00:00Z');
  // History: each commit edits one function in each of two files, spread over 90 days.
  const variants = Array.from({ length: FILES }, () =>
    Array.from({ length: FUNCTIONS_PER_FILE }, () => 'first'),
  );
  const start = Date.parse('2026-09-05T12:00:00Z');
  for (let c = 0; c < HISTORY_COMMITS; c++) {
    for (const f of [(c * 7) % FILES, (c * 13 + 5) % FILES]) {
      (variants[f] as string[])[c % FUNCTIONS_PER_FILE] = `edit ${c}`;
      writeFileSync(join(repo, 'src', `m${f}.ts`), source(f, variants[f] as string[]));
    }
    const date = new Date(start + c * 12 * 3_600_000).toISOString();
    const trailer = c % 2 === 0 ? '\n\nCo-Authored-By: Claude <noreply@anthropic.com>' : '';
    commit(`Change ${c}${trailer}`, date);
  }
  return lines;
}

/** Runs the CLI from source as a user would, in its own Node process. */
async function status(): Promise<{ ms: number; stdout: string }> {
  const started = performance.now();
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--conditions=source', BIN, 'status', '--json', '--repo', repo],
    { env: process.env, maxBuffer: 64 * 1024 * 1024 },
  );
  return { ms: performance.now() - started, stdout };
}

describe.runIf(enabled)('naur status performance (spec section 21.2)', () => {
  it('measures a 50,000-line repository in under 10 s cold and 2 s warm', async () => {
    const home = join(work, 'home');
    mkdirSync(home);
    for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_DATA_HOME']) {
      vi.stubEnv(name, home);
    }
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, '.claude'));
    vi.stubEnv('CODEX_HOME', join(home, '.codex'));
    vi.stubEnv('COPILOT_HOME', join(home, '.copilot'));
    vi.stubEnv('NAUR_NOW', '2026-11-30T12:00:00Z');
    const lines = makeRepo();
    expect(lines).toBeGreaterThanOrEqual(50_000);

    const cold = await status();
    const warm = await status();
    const report = JSON.parse(cold.stdout) as {
      regions: { agent: number; mixed: number; human: number };
    };
    console.log(
      `naur status, ${lines} lines: cold ${Math.round(cold.ms)} ms, warm ${Math.round(warm.ms)} ms`,
    );
    expect(report.regions.agent + report.regions.mixed + report.regions.human).toBe(
      FILES * FUNCTIONS_PER_FILE,
    );
    expect(warm.stdout).toBe(cold.stdout);
    expect(cold.ms).toBeLessThan(10_000);
    expect(warm.ms).toBeLessThan(2_000);
  }, 300_000);
});
