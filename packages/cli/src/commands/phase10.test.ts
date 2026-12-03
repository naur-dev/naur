// Phase 10 commands on a small real git repository: naur explain (AI off, a drill open, and a
// full run through a fake AI CLI with the one-time consent), naur doctor --ai with AI off and
// on, and the drill's consent question. The AI CLI is a stand-in script: nothing real is run,
// and nothing reaches the network. Every folder naur could read is redirected.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { CONSENT_FILE, readAudit } from '@naur/ai';
import { DEFAULT_CONFIG, dataDir, type NaurConfig, repoDataDir, repoId } from '@naur/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DRILL_LOCK_FILE } from '../drill/lock.ts';
import { exitCodeFor } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { createProgram } from '../program.ts';
import { aiDoctorReport, renderAiDoctor } from './doctor-ai.ts';

vi.setConfig({ testTimeout: 60_000 });

const work = mkdtempSync(join(tmpdir(), 'naur-phase10-'));
const home = join(work, 'home');
const repo = join(work, 'repo');
const NOW = '2026-12-04T12:00:00.000Z';
const EMAIL = 'me@example.com';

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
  return total * 1.2;
}
`;

/** A stand-in for Claude Code: records its arguments, answers like `claude -p --output-format json`. */
function fakeClaude(dir: string): string {
  const script = join(dir, 'fake-claude.js');
  writeFileSync(
    script,
    `#!/usr/bin/env node
require('fs').writeFileSync(${JSON.stringify(join(dir, 'argv.json'))}, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({ type: 'result', result: 'It adds up the items and adds 20% VAT.' }));
`,
  );
  if (process.platform === 'win32') {
    const shim = join(dir, 'claude.cmd');
    writeFileSync(shim, '@ECHO off\r\n"%_prog%"  "%dp0%\\fake-claude.js" %*\r\n');
    return shim;
  }
  chmodSync(script, 0o755);
  return script;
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
  git(repo, ['init', '--quiet', '-b', 'main']);
  git(repo, ['config', 'user.email', EMAIL]);
  git(repo, ['config', 'user.name', 'Me']);
  write(repo, 'src/billing/invoice.ts', INVOICE);
  git(repo, ['add', '.']);
  git(
    repo,
    ['commit', '--quiet', '-m', 'Add invoices\n\nCo-Authored-By: Claude <noreply@anthropic.com>'],
    {
      ...process.env,
      GIT_AUTHOR_DATE: '2026-11-20T12:00:00Z',
      GIT_COMMITTER_DATE: '2026-11-20T12:00:00Z',
    },
  );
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

const personalDir = () =>
  repoDataDir(repoId(git(repo, ['rev-list', '--max-parents=0', 'HEAD']).trim(), undefined), {
    platform: process.platform,
    env: process.env,
    home,
  });

/** The repository's config with the AI layer on, using the fake Claude Code. */
function aiOn(claude: string) {
  write(
    repo,
    '.naur/config.toml',
    `schema_version = 1
[ai]
enabled = true
send_code = true
provider = "claude-code"
[ai.cli_paths]
claude-code = '${claude}'
[drills]
explain = true
`,
  );
}

describe('naur explain', () => {
  it('needs the AI layer, and says how to turn it on', async () => {
    rmSync(join(repo, '.naur'), { recursive: true, force: true });
    const run = await naur(['explain', 'computeTotals']);
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toMatch(/naur config set ai\.enabled true/);
  });

  it('explains through the AI CLI after the one-time consent, and logs sizes only', async () => {
    const tools = mkdtempSync(join(work, 'tools-'));
    aiOn(fakeClaude(tools));
    // No terminal to ask in: nothing is sent.
    const silent = await naur(['explain', 'computeTotals']);
    expect(silent.exitCode).not.toBe(0);
    expect(silent.stderr).toMatch(/one-time confirmation/);
    expect(existsSync(join(tools, 'argv.json'))).toBe(false);
    // In a terminal: asked once, naming the tool and where the code goes.
    const questions: string[] = [];
    const prompt = async (q: string) => {
      questions.push(q);
      return 'y';
    };
    const run = await naur(['explain', 'computeTotals'], { interactive: true, prompt });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('It adds up the items and adds 20% VAT.');
    expect(run.stdout).toContain('Explained by Claude Code');
    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatch(/Claude Code.*AI service/);
    // Claude Code ran in print mode with no tools and no saved session.
    const argv = JSON.parse(readFileSync(join(tools, 'argv.json'), 'utf8')) as string[];
    expect(argv).toEqual(expect.arrayContaining(['-p', '--no-session-persistence', '--tools', '']));
    expect(argv.join('\n')).toContain('for (const item of items)');
    // Asked once only.
    await naur(['explain', 'computeTotals'], { interactive: true, prompt });
    expect(questions).toHaveLength(1);
    expect(existsSync(join(personalDir(), CONSENT_FILE))).toBe(true);
    const audit = await readAudit(personalDir());
    expect(audit.map((a) => a.purpose)).toEqual(['explain', 'explain']);
    expect(readFileSync(join(personalDir(), 'ai-requests.jsonl'), 'utf8')).not.toContain(
      'computeTotals',
    );
  });

  it('refuses while a drill is open (section 10.6)', async () => {
    const tools = mkdtempSync(join(work, 'tools-'));
    aiOn(fakeClaude(tools));
    const root = dataDir({ platform: process.platform, env: process.env, home });
    mkdirSync(root, { recursive: true });
    const lock = join(root, DRILL_LOCK_FILE);
    writeFileSync(lock, JSON.stringify({ schemaVersion: 1, pid: process.pid, startedAt: NOW }));
    try {
      const run = await naur(['explain', 'computeTotals'], {
        interactive: true,
        prompt: async () => 'y',
      });
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toMatch(/drill is open/);
      expect(existsSync(join(tools, 'argv.json'))).toBe(false);
    } finally {
      rmSync(lock, { force: true });
    }
  });
});

describe('naur drill and the AI consent', () => {
  it('runs without AI when the user does not confirm, and says so', async () => {
    const tools = mkdtempSync(join(work, 'tools-'));
    aiOn(fakeClaude(tools));
    rmSync(join(personalDir(), CONSENT_FILE), { force: true });
    const input = new PassThrough();
    input.end();
    const questions: string[] = [];
    const run = await naur(['drill', '--plain'], {
      interactive: true,
      prompt: async (q) => {
        questions.push(q);
        return 'n';
      },
      input,
    });
    expect(questions).toHaveLength(1);
    expect(run.stderr).toMatch(/AI is off for this session: sending code was not confirmed/);
    expect(existsSync(join(personalDir(), CONSENT_FILE))).toBe(false);
    expect(existsSync(join(tools, 'argv.json'))).toBe(false);
  });
});

describe('naur doctor --ai', () => {
  const ai = (over: Partial<NaurConfig['ai']>): NaurConfig => ({
    ...DEFAULT_CONFIG,
    ai: { ...DEFAULT_CONFIG.ai, ...over },
  });
  const bare = { PATH: '', HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home };

  it('with AI off: asks nothing, lists engines, says how to turn it on', async () => {
    let fetched = 0;
    const counting = (() => {
      fetched++;
      return Promise.reject(new Error('no'));
    }) as typeof fetch;
    const report = await aiDoctorReport(
      ai({}),
      { ...bare, OPENAI_API_KEY: 'sk-secret' },
      mkdtempSync(join(work, 'd-')),
      new Date(NOW),
      counting,
    );
    expect(fetched).toBe(0);
    expect(report.enabled).toBe(false);
    // OpenAI has a key but no model: the report says what to set.
    expect(report.engine).toBeNull();
    expect(report.engineProblem).toMatch(/\[ai\]\.model/);
    expect(JSON.stringify(report)).not.toContain('sk-secret');
    const text = renderAiDoctor(report);
    expect(text).toContain('off (default)');
    expect(text).toContain('naur config set ai.enabled true');
    expect(text).toMatch(/Ollama \(local\)\s+not checked \(AI is off\)/);
    expect(text).toMatch(/set \[ai\]\.model/);
  });

  it('with AI on: probes Ollama, names where code goes, and counts what was sent', async () => {
    const dataDirPath = mkdtempSync(join(work, 'd-'));
    writeFileSync(
      join(dataDirPath, 'ai-requests.jsonl'),
      `${JSON.stringify({
        schemaVersion: 1,
        at: '2026-12-03T10:00:00.000Z',
        engine: 'ollama',
        model: 'qwen3',
        purpose: 'hint',
        bytesSent: 2048,
        bytesReceived: 100,
        ok: true,
      })}\n`,
    );
    const ollama = (async () =>
      new Response(JSON.stringify({ models: [{ name: 'qwen3' }] }))) as unknown as typeof fetch;
    const report = await aiDoctorReport(
      ai({ enabled: true, send_code: true }),
      bare,
      dataDirPath,
      new Date(NOW),
      ollama,
    );
    expect(report.engine).toEqual({
      id: 'ollama',
      label: 'Ollama (local)',
      destination: 'this machine',
    });
    expect(report.consent).toBe(false);
    expect(report.requests).toMatchObject({ total: 1, bytesSent: 2048, failed: 0 });
    const text = renderAiDoctor(report);
    expect(text).toContain('auto → Ollama (local), sends to this machine');
    expect(text).toContain('2.0 KB sent');
    expect(text).not.toContain('To turn it on');
  });
});
