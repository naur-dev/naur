// Phase 10 acceptance (spec sections 13 rule 1, and 22): with the AI layer disabled, no network
// call happens across every command except the explicit publishing commands.
//
// Every way a Node program reaches the network is rigged to fail and record: fetch, http and
// https requests, net and tls connections, and DNS lookups. Every program started is recorded
// too, so the test also proves no AI tool (claude, codex, gemini, opencode, copilot) runs.
// Each command of the CLI then runs in a real repository with agent-written code. A guard fails
// if a command is added without being covered here.
import * as childProcess from 'node:child_process';
import { execFileSync } from 'node:child_process';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { PassThrough } from 'node:stream';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';
import { type CliIo, createProgram, exitCodeFor } from 'naur-cli';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const work = mkdtempSync(join(tmpdir(), 'naur-nonet-'));
const home = join(work, 'home');
const repo = join(work, 'shop');

const env: Record<string, string | undefined> = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  LOCALAPPDATA: home,
  APPDATA: home,
  XDG_DATA_HOME: home,
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  CODEX_HOME: join(home, '.codex'),
  COPILOT_HOME: join(home, '.copilot'),
  // An AI key in the environment must not make naur use the network while AI is off.
  ANTHROPIC_API_KEY: 'sk-test-not-used',
  NAUR_NOW: '2026-12-04T10:00:00.000Z',
};

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-C', repo, '-c', 'user.email=me@example.com', '-c', 'user.name=Me', ...args],
    {
      encoding: 'utf8',
    },
  );

/** Every network attempt, by API. */
const network: string[] = [];
/** Every program started. */
const programs: string[] = [];
const restore: (() => void)[] = [];

function trap<T extends object>(target: T, key: keyof T & string, name: string) {
  const original = target[key];
  (target as Record<string, unknown>)[key] = (...args: unknown[]) => {
    network.push(`${name}(${String(args[0]).slice(0, 80)})`);
    throw new Error(`network blocked in a test: ${name}`);
  };
  restore.push(() => {
    (target as Record<string, unknown>)[key] = original;
  });
}

type ProgramApi =
  | 'spawn'
  | 'execFile'
  | 'spawnSync'
  | 'execFileSync'
  | 'exec'
  | 'execSync'
  | 'fork';

function watchPrograms(key: ProgramApi) {
  const target = childProcess as unknown as Record<string, (...a: unknown[]) => unknown>;
  const original = target[key] as (...a: unknown[]) => unknown;
  // The CommonJS module object is the one Node's ESM named exports are synced from.
  const cjs = (childProcess as unknown as { default: Record<string, unknown> }).default;
  cjs[key] = (...args: unknown[]) => {
    programs.push(basename(String(args[0])).toLowerCase());
    return original(...args);
  };
  restore.push(() => {
    cjs[key] = original;
  });
}

beforeAll(() => {
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(repo, 'src', 'cart.ts'),
    `export function priceOf(qty: number, unit: number): number {
  if (qty <= 0) {
    return 0;
  }
  return qty * unit;
}

export function refund(qty: number): number {
  const amount = priceOf(qty, 5);
  return amount + 1;
}
`,
  );
  git('init', '--quiet');
  // naur team share needs the member's email (for the salted hash).
  git('config', 'user.email', 'me@example.com');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Add cart\n\nCo-Authored-By: Claude <noreply@anthropic.com>');

  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => {
    network.push(`fetch(${String(url)})`);
    throw new Error('network blocked in a test: fetch');
  }) as typeof fetch;
  restore.push(() => {
    globalThis.fetch = fetchOriginal;
  });
  for (const m of [http, https]) {
    trap(m, 'request', m === http ? 'http.request' : 'https.request');
    trap(m, 'get', m === http ? 'http.get' : 'https.get');
  }
  trap(http2, 'connect', 'http2.connect');
  trap(net, 'connect', 'net.connect');
  // Every TCP and TLS connection, however it was made, ends in Socket#connect.
  trap(net.Socket.prototype, 'connect', 'net.Socket#connect');
  trap(dgram, 'createSocket', 'dgram.createSocket');
  trap(net, 'createConnection', 'net.createConnection');
  trap(tls, 'connect', 'tls.connect');
  trap(dns, 'lookup', 'dns.lookup');
  trap(dns, 'resolve', 'dns.resolve');
  for (const key of ['resolve4', 'resolve6', 'resolveAny', 'resolveSrv', 'resolveTxt'] as const) {
    trap(dns, key, `dns.${key}`);
  }
  for (const key of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny'] as const) {
    trap(dns.promises, key, `dns.promises.${key}`);
  }
  for (const key of [
    'spawn',
    'execFile',
    'spawnSync',
    'execFileSync',
    'exec',
    'execSync',
    'fork',
  ] as const) {
    watchPrograms(key);
  }
  syncBuiltinESMExports();
});

afterAll(() => {
  for (const undo of restore.reverse()) undo();
  syncBuiltinESMExports();
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function naur(args: string[], input = '') {
  let stdout = '';
  let stderr = '';
  const stdin = new PassThrough();
  stdin.end(input);
  const io: CliIo = {
    cwd: repo,
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    env,
    interactive: false,
    input: stdin,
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

const mcpSession = [
  {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    },
  },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'naur_status', arguments: {} } },
  { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'naur_due', arguments: {} } },
  {
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'naur_region', arguments: { query: 'priceOf' } },
  },
  {
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'naur_explain_quiz_start', arguments: {} },
  },
]
  .map((m) => JSON.stringify(m))
  .join('\n');

/**
 * Every command, with arguments that make it do its real work. Publishing commands (check-pr
 * --post) are the only allowed exception, and do not exist yet.
 */
const RUNS: Record<string, { args: string[]; input?: string; expectExit?: number }[]> = {
  init: [{ args: ['init', '--yes'] }],
  status: [{ args: ['status'] }, { args: ['status', '--json'] }],
  prepare: [{ args: ['prepare', '--sessions', '1'] }],
  mark: [{ args: ['mark', 'src/cart.ts', '--agent', 'claude-code'] }],
  unmark: [{ args: ['unmark', 'src/cart.ts'] }],
  doctor: [
    { args: ['doctor'] },
    { args: ['doctor', '--ai'] },
    { args: ['doctor', '--ai', '--json'] },
  ],
  config: [
    { args: ['config', 'get', 'ai.enabled'] },
    { args: ['config', 'set', 'drills.new_per_day', '5'] },
  ],
  drill: [{ args: ['drill', '--plain'], input: '\ns\n' }],
  explain: [{ args: ['explain', 'priceOf'], expectExit: 2 }],
  mcp: [{ args: ['mcp'], input: `${mcpSession}\n` }],
  // --open is left out: it starts the system's file opener by design (tested with a fake one).
  report: [{ args: ['report'] }],
  badge: [{ args: ['badge'] }, { args: ['badge', '--metric', 'agent-share'] }],
  card: [{ args: ['card'] }, { args: ['card', '--png', '--theme', 'light'] }],
  team: [{ args: ['team', 'share', '--yes'] }, { args: ['team', 'view'] }],
};

describe('no network with the AI layer off (section 13, rule 1)', () => {
  it('runs every command without one network request or AI tool', async () => {
    const commands = createProgram({ cwd: repo, stdout: () => {}, stderr: () => {} }).commands.map(
      (c) => c.name(),
    );
    // A new command must be added to RUNS, or this guard fails.
    expect(commands.sort()).toEqual(Object.keys(RUNS).sort());

    for (const [name, runs] of Object.entries(RUNS)) {
      for (const run of runs) {
        const result = await naur(run.args, run.input);
        expect(result.exitCode, `${run.args.join(' ')}: ${result.stderr}`).toBe(
          run.expectExit ?? 0,
        );
        expect(network, `network from naur ${run.args.join(' ')}`).toEqual([]);
        if (name === 'explain') expect(result.stderr).toMatch(/needs the AI layer, which is off/);
        if (name === 'mcp') {
          const replies = result.stdout
            .trim()
            .split('\n')
            .map((l) => JSON.parse(l));
          // Replies may come in any order (JSON-RPC matches them by id).
          expect(replies.map((r) => r.id).sort()).toEqual([1, 2, 3, 4, 5, 6]);
        }
        if (run.args.join(' ') === 'doctor --ai --json') {
          const report = JSON.parse(result.stdout);
          expect(report.enabled).toBe(false);
          expect(report.engines.find((e: { id: string }) => e.id === 'ollama').note).toMatch(
            /not checked/,
          );
        }
      }
    }
    const aiTools = programs.filter((p) =>
      /^(claude|codex|gemini|opencode|copilot)(\.(exe|cmd))?$/.test(p),
    );
    expect(aiTools).toEqual([]);
    // The traps are live, also for code that imported the functions by name, and the watcher
    // sees programs: a request or an AI tool would have been caught.
    await expect(fetch('https://example.com')).rejects.toThrow(/network blocked/);
    const { request } = await import('node:http');
    expect(() => request('http://example.com')).toThrow(/network blocked/);
    const { connect } = await import('node:net');
    expect(() => connect(80, 'example.com')).toThrow(/network blocked/);
    expect(programs.some((p) => /^git(\.exe)?$/.test(p))).toBe(true);
    network.length = 0;
  });

  it('starts no process that uses the network either (the background prepare included)', async () => {
    // naur as its own process, with a preload (inherited through NODE_OPTIONS by every Node
    // process it starts) that records any network use or AI tool to a log file.
    const log = join(work, 'subprocess-network.log');
    const loaded = join(work, 'subprocess-loaded.log');
    const preload = join(work, 'trap-network.mjs');
    writeFileSync(
      preload,
      `import { appendFileSync } from 'node:fs';
import net from 'node:net';
import dgram from 'node:dgram';
import dns from 'node:dns';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const LOG = ${JSON.stringify(log)};
appendFileSync(${JSON.stringify(loaded)}, process.pid + ' ' + process.argv.slice(2).join(' ') + '\\n');
const note = (what) => appendFileSync(LOG, process.pid + ' ' + what + '\\n');
globalThis.fetch = async (url) => { note('fetch ' + url); throw new Error('blocked'); };
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // A local pipe (stdio, IPC) is not the network; a host and port is.
  const first = args[0];
  const path = typeof first === 'string' || (first && typeof first === 'object' && first.path);
  if (!path) note('connect ' + JSON.stringify(first));
  return connect.apply(this, args);
};
dgram.createSocket = (...a) => { note('udp'); throw new Error('blocked'); };
dns.lookup = (host, ...a) => { note('dns ' + host); throw new Error('blocked'); };
for (const key of ['spawn', 'execFile', 'spawnSync', 'execFileSync', 'exec', 'execSync']) {
  const original = childProcess[key];
  childProcess[key] = (cmd, ...rest) => {
    if (/(^|[\\\\/])(claude|codex|gemini|opencode|copilot)(\\.(exe|cmd))?$/i.test(String(cmd))) note('ai tool ' + cmd);
    return original(cmd, ...rest);
  };
}
syncBuiltinESMExports();
`,
    );
    const bin = join(import.meta.dirname, '..', 'packages', 'cli', 'src', 'bin', 'naur.ts');
    const childEnv = {
      ...env,
      NODE_OPTIONS:
        `${process.env.NODE_OPTIONS ?? ''} --import=${pathToFileURL(preload).href}`.trim(),
    };
    const run = (args: string[], input = '') =>
      childProcess.spawnSync(process.execPath, ['--conditions=source', bin, ...args], {
        cwd: repo,
        env: childEnv,
        input,
        encoding: 'utf8',
        timeout: 120_000,
      });
    for (const args of [
      ['status', '--json'],
      ['doctor', '--ai'],
      ['drill', '--plain'],
    ]) {
      const result = run(args, args[0] === 'drill' ? '\ns\n' : '');
      expect(result.status, `${args.join(' ')}: ${result.stderr}`).toBe(0);
    }
    // Every naur process loaded the preload, and the drill started the background prepare
    // with it (detached, so it may take a moment to start): wait for it to finish.
    const loadedLines = () => (existsSync(loaded) ? readFileSync(loaded, 'utf8') : '');
    let prepare: RegExpExecArray | null = null;
    for (let i = 0; i < 300 && !prepare; i++) {
      prepare = /^(\d+) prepare --sessions 3/m.exec(loadedLines());
      if (!prepare) await new Promise((r) => setTimeout(r, 100));
    }
    const started = loadedLines();
    for (const command of ['status --json', 'doctor --ai', 'drill --plain']) {
      expect(started).toContain(command);
    }
    expect(prepare, started).not.toBeNull();
    const pid = Number(prepare?.[1]);
    for (let i = 0; i < 600; i++) {
      try {
        process.kill(pid, 0);
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toBe('');
  });
});
