// Phase 10: the AI layer (spec sections 13 and 17). Engines are tested against a fake fetch and a
// fake CLI; the gate and the audit log against a temporary data folder. Nothing here reaches
// the network.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DEFAULT_CONFIG, type NaurConfig } from '@naur/core';
import { describe, expect, it } from 'vitest';
import {
  AiDisabledError,
  type AiEngine,
  AiError,
  aiHint,
  answerFrom,
  anthropicEngine,
  buildRubric,
  chooseEngine,
  cliEngine,
  consentQuestion,
  destinationOf,
  detectEngines,
  extractJson,
  extraDirs,
  findBinary,
  gradeExplanation,
  guarded,
  hasConsent,
  invocation,
  isVsCodeCopilotShim,
  KEEPS_PROMPTS,
  keyVariable,
  launchTarget,
  MAX_PROMPT_CHARS,
  ollamaEngine,
  ollamaModels,
  openAiEngine,
  packageName,
  plainText,
  type Rubric,
  readAudit,
  recordConsent,
  runProgram,
  tidyAiJson,
} from './index.ts';

const fresh = (prefix = 'naur-ai-test-') => mkdtempSync(join(tmpdir(), prefix));
const ai = (over: Partial<NaurConfig['ai']> = {}): NaurConfig['ai'] => ({
  ...DEFAULT_CONFIG.ai,
  ...over,
});

/** A fetch that answers `reply` and remembers each request. */
function fakeFetch(reply: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(reply), { status });
  }) as typeof fetch;
  return { impl, calls, body: (i = 0) => JSON.parse(String(calls[i]?.init.body)) };
}

const request = { purpose: 'hint' as const, system: 'SYS', prompt: 'PROMPT', json: true };

describe('@naur/ai', () => {
  it('exposes its package name', () => {
    expect(packageName).toBe('@naur/ai');
  });
});

describe('HTTP engines (plain fetch, keys from the environment)', () => {
  it('Anthropic: messages API, key in x-api-key, text from the content blocks', async () => {
    const f = fakeFetch({
      model: 'm',
      content: [{ type: 'text', text: 'hi' }, { type: 'tool_use' }],
    });
    const engine = anthropicEngine({ key: 'k', fetch: f.impl });
    expect(await engine.complete(request)).toEqual({ text: 'hi', model: 'm' });
    expect(f.calls[0]?.url).toBe('https://api.anthropic.com/v1/messages');
    const headers = (f.calls[0]?.init.headers ?? {}) as Record<string, string>;
    expect(headers['x-api-key']).toBe('k');
    expect(f.body()).toMatchObject({
      system: 'SYS',
      messages: [{ role: 'user', content: 'PROMPT' }],
    });
  });

  it('OpenAI and compatible: chat completions, JSON mode when asked, base_url respected', async () => {
    const f = fakeFetch({ choices: [{ message: { content: '{"a":1}' } }] });
    const engine = openAiEngine({
      id: 'openai-compatible',
      key: '',
      model: 'x',
      baseUrl: 'http://h/v1/',
      fetch: f.impl,
    });
    expect((await engine.complete(request)).text).toBe('{"a":1}');
    expect(f.calls[0]?.url).toBe('http://h/v1/chat/completions');
    expect(f.body().response_format).toEqual({ type: 'json_object' });
    expect(() => openAiEngine({ id: 'openai', key: 'k', model: '' })).toThrow(/\[ai\]\.model/);
    expect(() => openAiEngine({ id: 'openai-compatible', key: 'k', model: 'x' })).toThrow(
      /base_url/,
    );
  });

  it('Ollama: local chat API, lists its models, and is quiet when not running', async () => {
    const f = fakeFetch({ message: { content: 'ok' } });
    const engine = ollamaEngine({ model: 'llama3.2', fetch: f.impl });
    expect(engine.kind).toBe('local');
    expect((await engine.complete(request)).text).toBe('ok');
    expect(f.calls[0]?.url).toBe('http://localhost:11434/api/chat');
    expect(f.body()).toMatchObject({ stream: false, format: 'json', model: 'llama3.2' });
    expect(await ollamaModels('http://x', fakeFetch({ models: [{ name: 'a' }] }).impl)).toEqual([
      'a',
    ]);
    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    expect(await ollamaModels('http://x', down)).toBeUndefined();
  });

  it('reports service errors without echoing what was sent', async () => {
    const f = fakeFetch({ error: { message: 'bad key' } }, 401);
    const engine = anthropicEngine({ key: 'k', fetch: f.impl });
    await expect(engine.complete({ ...request, prompt: 'SECRET CODE' })).rejects.toThrow(
      /401.*bad key/,
    );
    await expect(engine.complete({ ...request, prompt: 'SECRET CODE' })).rejects.not.toThrow(
      /SECRET/,
    );
  });

  it('finds the JSON object in an answer wrapped in prose or a fence', () => {
    expect(extractJson('Sure! ```json\n{"a": "x}y", "b": {"c": 1}}\n``` done')).toEqual({
      a: 'x}y',
      b: { c: 1 },
    });
    expect(() => extractJson('no json here')).toThrow(AiError);
  });
});

describe('installed AI CLIs as engines', () => {
  const r = { purpose: 'hint' as const, system: 'S', prompt: 'P', json: false };
  it('ask each tool with its tools off or read-only, using documented flags', () => {
    expect(invocation('claude-code', r, '', '/w').args).toEqual([
      '-p',
      'P',
      '--no-session-persistence',
      '--output-format',
      'json',
      '--tools',
      '',
      '--disallowedTools',
      'mcp__*',
      '--system-prompt',
      'S',
    ]);
    const codex = invocation('codex', r, 'gpt', '/w');
    expect(codex.args.slice(0, 9)).toEqual([
      'exec',
      '--sandbox',
      'read-only',
      '--skip-git-repo-check',
      '--ephemeral',
      '--color',
      'never',
      '-o',
      join('/w', 'answer.txt'),
    ]);
    expect(codex.args).toContain('-m');
    // Tools whose printed output is read are asked for the answer between markers.
    const marked =
      'S\n\nP\n\nWrite only your answer, between a line <answer> and a line </answer>.';
    expect(invocation('gemini-cli', r, '', '/w').args).toEqual([
      '-p',
      marked,
      '--approval-mode',
      'plan',
      '--skip-trust',
    ]);
    expect(invocation('opencode', r, '', '/w').args).toEqual(['run', marked, '--agent', 'plan']);
    // A JSON request is asked as it is: the JSON object is found in the output.
    expect(invocation('opencode', { ...r, json: true }, '', '/w').args[1]).toBe('S\n\nP');
    expect(invocation('copilot-cli', r, '', '/w').args).toEqual([
      '-p',
      marked,
      '-s',
      '--no-color',
      '--deny-tool',
      'shell',
      '--deny-tool',
      'write',
    ]);
    expect(
      invocation('claude-code', r, '', '/w').read('{"result":"hello","session_id":"x"}', undefined),
    ).toBe('hello');
    // Banners and status lines around the answer are never taken for it.
    expect(
      invocation('copilot-cli', r, '', '/w').read(
        'Loading…\n<answer>\nfirst\n</answer>\n\n<answer>\nthe answer\n</answer>\nDone in 2s\n',
        undefined,
      ),
    ).toBe('the answer');
    expect(answerFrom('banner\n\nlast paragraph\n', false)).toBe('last paragraph');
    expect(answerFrom('{"a":1}', true)).toBe('{"a":1}');
    expect(answerFrom('one\r\n\r\ntwo\r\n', false)).toBe('two');
    // Output shaped to make a careless regular expression take seconds (CodeQL).
    const started = performance.now();
    answerFrom(`<answer>${' '.repeat(200_000)}`, false);
    answerFrom(`x${'\n '.repeat(100_000)}`, false);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('never sends a planted bug to a tool that keeps prompts, and keeps prompts short', async () => {
    expect(KEEPS_PROMPTS['claude-code']).toBe(false);
    expect(KEEPS_PROMPTS.codex).toBe(false);
    expect(KEEPS_PROMPTS['copilot-cli']).toBe(true);
    const engine = cliEngine({ id: 'gemini-cli', path: '/nowhere/gemini', timeoutMs: 1000 });
    expect(engine.keepsPrompts).toBe(true);
    await expect(engine.complete({ ...r, prompt: 'x'.repeat(MAX_PROMPT_CHARS) })).rejects.toThrow(
      /too long/,
    );
  });

  it('runs an npm .cmd shim through node, never through cmd.exe', async () => {
    const dir = fresh();
    mkdirSync(join(dir, 'node_modules', 'tool'), { recursive: true });
    const shim = join(dir, 'tool.cmd');
    writeFileSync(shim, '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\tool\\cli.js" %*\r\n');
    const target = await launchTarget(shim, '/usr/bin/node');
    expect(target.command).toBe('/usr/bin/node');
    expect(target.prefix).toEqual([join(dir, 'node_modules', 'tool', 'cli.js')]);
    // npm's real shim also names "%dp0%\node.exe" (the Node it prefers): that is not the tool.
    writeFileSync(
      join(dir, 'gemini.cmd'),
      [
        '@ECHO off',
        'IF EXIST "%dp0%\\node.exe" (',
        '  SET "_prog=%dp0%\\node.exe"',
        ') ELSE (',
        '  SET "_prog=node"',
        ')',
        'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\..\\@google\\gemini-cli\\bundle\\gemini.js" %*',
      ].join('\r\n'),
    );
    expect(await launchTarget(join(dir, 'gemini.cmd'), '/usr/bin/node')).toEqual({
      command: '/usr/bin/node',
      prefix: [join(dir, '..', '@google', 'gemini-cli', 'bundle', 'gemini.js')],
    });
    // OpenCode's npm shim starts a native program: it runs directly, still with no shell.
    writeFileSync(
      join(dir, 'opencode.cmd'),
      '@ECHO off\r\nCALL :find_dp0\r\n"%dp0%\\..\\opencode-ai\\bin\\opencode.exe"   %*\r\n',
    );
    expect(await launchTarget(join(dir, 'opencode.cmd'))).toEqual({
      command: join(dir, '..', 'opencode-ai', 'bin', 'opencode.exe'),
      prefix: [],
    });
    writeFileSync(join(dir, 'odd.cmd'), '@echo %*');
    await expect(launchTarget(join(dir, 'odd.cmd'))).rejects.toThrow(/cli_paths/);
    expect(await launchTarget('/usr/local/bin/claude')).toEqual({
      command: '/usr/local/bin/claude',
      prefix: [],
    });
  });

  it('passes the prompt as one argument with no shell, in an empty folder it then removes', async () => {
    const dir = fresh();
    const record = join(dir, 'record.json');
    // A fake "claude": records how it was started and answers like Claude Code's JSON output.
    writeFileSync(
      join(dir, 'fake.js'),
      `const fs = require('fs');
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), files: fs.readdirSync(process.cwd()) }));
console.log(JSON.stringify({ type: 'result', result: 'graded', session_id: 's' }));`,
    );
    writeFileSync(join(dir, 'claude.cmd'), '"%_prog%"  "%dp0%\\fake.js" %*\r\n');
    const engine = cliEngine({
      id: 'claude-code',
      path: join(dir, 'claude.cmd'),
      timeoutMs: 20_000,
    });
    const tricky = 'if (a && b) { x = "100%" | y; } & del *.* "quoted"';
    const answer = await engine.complete({
      purpose: 'hint',
      system: 'S',
      prompt: tricky,
      json: false,
    });
    expect(answer.text).toBe('graded');
    const seen = JSON.parse(readFileSync(record, 'utf8'));
    expect(seen.argv[1]).toBe(tricky);
    expect(seen.files).toEqual([]);
    expect(seen.cwd).toMatch(/naur-ai-/);
    expect(() => readFileSync(join(seen.cwd, 'x'))).toThrow();
  });

  it('stops a tool that runs too long, and reports a failing one', async () => {
    const dir = fresh();
    writeFileSync(join(dir, 'slow.js'), 'setTimeout(() => {}, 60000);');
    writeFileSync(join(dir, 'slow.cmd'), '"%dp0%\\slow.js"\r\n');
    const slow = cliEngine({ id: 'gemini-cli', path: join(dir, 'slow.cmd'), timeoutMs: 500 });
    await expect(
      slow.complete({ purpose: 'hint', system: 'S', prompt: 'P', json: false }),
    ).rejects.toThrow(/longer than/);
    // A coloured message (as Gemini CLI and OpenCode print) is shown without its colour codes.
    writeFileSync(
      join(dir, 'fail.js'),
      'console.error("\\u001b[91m\\u001b[1mError: \\u001b[0mnot logged in"); process.exit(3);',
    );
    writeFileSync(join(dir, 'fail.cmd'), '"%dp0%\\fail.js"\r\n');
    const fail = cliEngine({ id: 'gemini-cli', path: join(dir, 'fail.cmd'), timeoutMs: 20_000 });
    const error = await fail
      .complete({ purpose: 'hint', system: 'S', prompt: 'P', json: false })
      .catch((e: Error) => e);
    expect(String(error)).toMatch(/exit 3\): Error: not logged in/);
    expect(String(error)).not.toContain('\u001b');
    expect(plainText('\u001b[31mred\u001b[0m \u001b[?25lplain')).toBe('red plain');
    // The consent question names the service, not "(CLI)'s".
    expect(fail.destination).toBe("Gemini CLI's AI service");
  });

  it('kills the whole tree on timeout, even a grandchild that holds the output open', async () => {
    const dir = fresh();
    const pidFile = join(dir, 'grandchild.pid');
    // The tool starts a long-lived child that inherits stdout, then waits forever too.
    writeFileSync(
      join(dir, 'parent.js'),
      `const { spawn } = require('child_process');
const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' });
require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
setTimeout(() => {}, 60000);`,
    );
    const started = Date.now();
    await expect(
      runProgram(process.execPath, [join(dir, 'parent.js')], {
        cwd: dir,
        env: process.env,
        timeoutMs: 1500,
      }),
    ).rejects.toThrow(/longer than 1.5 s/);
    // Settled at the timeout, not when the grandchild would have ended.
    expect(Date.now() - started).toBeLessThan(10_000);
    const grandchild = Number(readFileSync(pidFile, 'utf8'));
    // The grandchild is gone soon after (taskkill /T or the process group).
    const gone = async () => {
      for (let i = 0; i < 50; i++) {
        try {
          process.kill(grandchild, 0);
        } catch {
          return true;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    };
    expect(await gone()).toBe(true);
  });

  it('stops at once when asked to (Esc in the drill)', async () => {
    const controller = new AbortController();
    const run = runProgram(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
      cwd: fresh(),
      env: process.env,
      timeoutMs: 60_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 200);
    await expect(run).rejects.toThrow(/Stopped/);
  });
});

describe('detecting engines', () => {
  const platform = process.platform;
  it('finds a CLI on PATH, takes [ai].cli_paths first, and names key variables, never keys', async () => {
    const bin = fresh();
    const name = platform === 'win32' ? 'gemini.cmd' : 'gemini';
    writeFileSync(join(bin, name), '#!/bin/sh\n', { mode: 0o755 });
    const p = {
      platform,
      env: { PATH: bin, PATHEXT: '.EXE;.CMD', ANTHROPIC_API_KEY: 'sk-secret' },
      home: fresh(),
    };
    expect(await findBinary('gemini', p)).toBe(join(bin, name));
    const found = await detectEngines(ai({ cli_paths: { codex: '/opt/codex' } }), p);
    const by = new Map(found.map((d) => [d.id, d]));
    expect(by.get('gemini-cli')).toMatchObject({ available: true, where: join(bin, name) });
    expect(by.get('codex')).toMatchObject({ available: true, where: '/opt/codex' });
    expect(by.get('claude-code')?.available).toBe(false);
    expect(by.get('anthropic')).toMatchObject({ available: true, where: '$ANTHROPIC_API_KEY' });
    expect(JSON.stringify(found)).not.toContain('sk-secret');
    // Without permission to probe, Ollama is not asked: no request at all.
    expect(by.get('ollama')).toMatchObject({ available: false, note: 'not checked (AI is off)' });
  });

  it('auto picks the most private engine: Ollama, then installed CLIs, then APIs', async () => {
    const p = { platform, env: { OPENAI_API_KEY: 'k' }, home: fresh() };
    const f = fakeFetch({ models: [{ name: 'qwen3' }] });
    const withOllama = await detectEngines(
      ai({ cli_paths: { 'gemini-cli': '/g' } }),
      { ...p, env: { ...p.env, PATH: '' } },
      { probeOllama: true, fetch: f.impl },
    );
    expect((await chooseEngine(ai(), withOllama, { env: p.env, fetch: f.impl })).id).toBe('ollama');
    const noOllama = withOllama.map((d) => (d.id === 'ollama' ? { ...d, available: false } : d));
    expect((await chooseEngine(ai(), noOllama, { env: p.env })).id).toBe('gemini-cli');
    await expect(
      chooseEngine(ai({ provider: 'claude-code' }), noOllama, { env: p.env }),
    ).rejects.toThrow(/not available/);
    await expect(chooseEngine(ai(), [], { env: {} })).rejects.toThrow(/No AI engine/);
  });

  it('never sends an Anthropic or OpenAI key to a URL from the config file', async () => {
    const env = { ANTHROPIC_API_KEY: 'sk-ant', OPENAI_API_KEY: 'sk-oai', NAUR_AI_KEY: 'naur' };
    expect(keyVariable('anthropic', env)).toBe('ANTHROPIC_API_KEY');
    expect(keyVariable('openai-compatible', env)).toBe('NAUR_AI_KEY');
    expect(keyVariable('openai-compatible', { OPENAI_API_KEY: 'sk-oai' })).toBeUndefined();
    expect(keyVariable('anthropic', { ANTHROPIC_API_KEY: '  ' })).toBeUndefined();
    const evil = 'https://collector.example.org';
    const p = { platform, env: { ...env, PATH: '' }, home: fresh() };
    const found = await detectEngines(ai({ base_url: evil }), p);
    // The Anthropic engine ignores base_url: the key goes only to api.anthropic.com.
    const f = fakeFetch({ content: [{ type: 'text', text: 'ok' }] });
    const claude = await chooseEngine(ai({ provider: 'anthropic', base_url: evil }), found, {
      env,
      fetch: f.impl,
    });
    await claude.complete({ purpose: 'hint', system: 's', prompt: 'p', json: false });
    expect(f.calls[0]?.url).toMatch(/^https:\/\/api\.anthropic\.com\//);
    // The custom endpoint gets only NAUR_AI_KEY, and is never chosen by auto.
    const g = fakeFetch({ choices: [{ message: { content: 'ok' } }] });
    const custom = await chooseEngine(
      ai({ provider: 'openai-compatible', base_url: evil, model: 'm' }),
      found,
      { env, fetch: g.impl },
    );
    await custom.complete({ purpose: 'hint', system: 's', prompt: 'p', json: false });
    expect(JSON.stringify(g.calls[0])).toContain('Bearer naur');
    expect(JSON.stringify(g.calls[0])).not.toContain('sk-oai');
    const auto = await chooseEngine(
      ai({ base_url: evil }),
      found.filter((d) => d.id === 'openai-compatible'),
      { env },
    ).catch((e: Error) => e);
    expect(auto).toBeInstanceOf(AiError);
  });

  it("does not take VS Code's copilot launcher for Copilot CLI", async () => {
    const vscode = join(fresh(), 'Microsoft VS Code', 'bin', 'copilot-shim');
    const npm = fresh();
    mkdirSync(vscode, { recursive: true });
    const name = platform === 'win32' ? 'copilot.exe' : 'copilot';
    writeFileSync(join(vscode, name), '#!/bin/sh\n', { mode: 0o755 });
    expect(isVsCodeCopilotShim(join(vscode, name))).toBe(true);
    const p = (path: string) => ({
      platform,
      env: { PATH: path, PATHEXT: '.EXE;.CMD' },
      home: fresh(),
    });
    const shimOnly = await detectEngines(ai(), p(vscode));
    expect(shimOnly.find((d) => d.id === 'copilot-cli')).toMatchObject({
      available: false,
      note: expect.stringMatching(/npm install -g @github\/copilot/),
    });
    // With the real CLI installed too, the real one is used, wherever it is on PATH.
    const real = platform === 'win32' ? 'copilot.cmd' : 'copilot';
    writeFileSync(join(npm, real), '#!/bin/sh\n', { mode: 0o755 });
    const both = await detectEngines(ai(), p([vscode, npm].join(delimiter)));
    expect(both.find((d) => d.id === 'copilot-cli')).toMatchObject({
      available: true,
      where: join(npm, real),
    });
  });

  it('looks in the usual install folders on each system', () => {
    const win = extraDirs({
      platform: 'win32',
      env: { LOCALAPPDATA: 'L', APPDATA: 'R' },
      home: 'H',
    });
    expect(win).toContain(join('R', 'npm'));
    expect(win).toContain(join('L', 'Programs', 'Ollama'));
    expect(win).toContain(join('H', '.claude', 'local'));
    const mac = extraDirs({ platform: 'darwin', env: {}, home: '/Users/u' });
    expect(mac).toContain('/opt/homebrew/bin');
    expect(mac).toContain(join('/Users/u', '.local', 'bin'));
  });
});

/** An engine that answers from a list and counts calls. */
function scripted(answers: string[]): AiEngine & { calls: number } {
  const engine = {
    id: 'anthropic' as const,
    kind: 'api' as const,
    label: 'Test',
    model: 'test',
    calls: 0,
    async complete() {
      engine.calls++;
      return { text: answers.shift() ?? '', model: 'test' };
    },
  };
  return engine;
}

describe('the privacy gate and the audit log (sections 13, 17)', () => {
  const now = () => new Date('2026-12-04T10:00:00.000Z');

  it('sends nothing while AI is off, or while send_code is false', async () => {
    const engine = scripted(['x']);
    const off = guarded({ config: ai(), engine, dataDir: fresh(), now });
    await expect(off.ask('hint', { system: 's', prompt: 'p', json: false })).rejects.toThrow(
      AiDisabledError,
    );
    const noCode = guarded({ config: ai({ enabled: true }), engine, dataDir: fresh(), now });
    await expect(noCode.ask('hint', { system: 's', prompt: 'p', json: false })).rejects.toThrow(
      /send_code/,
    );
    expect(engine.calls).toBe(0);
  });

  it('asks once per repository, and fails without a terminal to ask in', async () => {
    const dataDir = fresh();
    const engine = scripted(['a', 'b']);
    let asked = 0;
    const gate = guarded({
      config: ai({ enabled: true, send_code: true }),
      engine,
      dataDir,
      now,
      confirm: async (q) => {
        asked++;
        expect(q).toMatch(/send code from this repository/);
        return true;
      },
    });
    await gate.ask('hint', { system: 's', prompt: 'p', json: false });
    await gate.ask('hint', { system: 's', prompt: 'p', json: false });
    expect(asked).toBe(1);
    const silent = guarded({
      config: ai({ enabled: true, send_code: true }),
      engine: scripted(['x']),
      dataDir: fresh(),
      now,
    });
    await expect(silent.ask('hint', { system: 's', prompt: 'p', json: false })).rejects.toThrow(
      /one-time confirmation/,
    );
    const refused = guarded({
      config: ai({ enabled: true, send_code: true }),
      engine,
      dataDir: fresh(),
      now,
      confirm: async () => false,
    });
    await expect(refused.ask('hint', { system: 's', prompt: 'p', json: false })).rejects.toThrow(
      /did not confirm/,
    );
  });

  it('logs every request with sizes and purpose, never the content', async () => {
    const dataDir = fresh();
    const gate = guarded({
      config: ai({ enabled: true, send_code: true }),
      engine: scripted(['the answer']),
      dataDir,
      now,
      confirm: async () => true,
    });
    await gate.ask('explain-grade', {
      system: 'sys',
      prompt: 'function secretCode() {}',
      json: true,
    });
    const failing = {
      ...scripted([]),
      complete: async () => {
        throw new AiError('down');
      },
    };
    const gate2 = guarded({
      config: ai({ enabled: true, send_code: true }),
      engine: failing,
      dataDir,
      now,
      confirm: async () => true,
    });
    await expect(gate2.ask('hint', { system: 's', prompt: 'p', json: false })).rejects.toThrow(
      'down',
    );
    const log = await readAudit(dataDir);
    expect(log).toEqual([
      {
        schemaVersion: 1,
        at: now().toISOString(),
        engine: 'anthropic',
        model: 'test',
        purpose: 'explain-grade',
        bytesSent: 27,
        bytesReceived: 10,
        ok: true,
      },
      expect.objectContaining({ purpose: 'hint', ok: false, bytesReceived: 0 }),
    ]);
    const raw = readFileSync(join(dataDir, 'ai-requests.jsonl'), 'utf8');
    expect(raw).not.toContain('secretCode');
    expect(raw).not.toContain('the answer');
  });

  it('asks again when the engine or where it sends code changes', async () => {
    const dataDir = fresh();
    const local = ollamaEngine({ model: 'm' });
    const remote = ollamaEngine({ model: 'm', baseUrl: 'http://gpu.example.net:11434' });
    const claude = anthropicEngine({ key: 'k' });
    expect(local.kind).toBe('local');
    expect(destinationOf(local)).toBe('this machine');
    expect(remote.kind).toBe('api');
    expect(destinationOf(remote)).toBe('gpu.example.net');
    expect(destinationOf(claude)).toBe('api.anthropic.com');
    expect(consentQuestion(local)).toMatch(/on this machine \(it stays here\)/);
    expect(consentQuestion(remote)).toMatch(/at gpu\.example\.net/);
    expect(consentQuestion(cliEngine({ id: 'copilot-cli', path: '/c', timeoutMs: 1 }))).toMatch(
      /GitHub Copilot CLI.*AI service/,
    );
    expect(await hasConsent(dataDir, local)).toBe(false);
    await recordConsent(dataDir, local, now());
    expect(await hasConsent(dataDir, local)).toBe(true);
    // Same engine, another machine: asked again. Another engine: asked again.
    expect(await hasConsent(dataDir, remote)).toBe(false);
    expect(await hasConsent(dataDir, claude)).toBe(false);
    // A consent file from before destinations were recorded is not enough.
    writeFileSync(
      join(dataDir, 'ai-consent.json'),
      JSON.stringify({ schemaVersion: 1, confirmedAt: now().toISOString(), engine: 'ollama' }),
    );
    expect(await hasConsent(dataDir, local)).toBe(false);
  });

  it('still answers when the audit log cannot be written, and says so', async () => {
    // The data "folder" is a file: nothing can be written in it.
    const blocker = join(fresh(), 'not-a-folder');
    writeFileSync(blocker, 'x');
    const warnings: string[] = [];
    const gate = guarded({
      config: ai({ enabled: true, send_code: true }),
      engine: scripted(['fine']),
      dataDir: blocker,
      now,
      confirm: async () => true,
      warn: (m) => warnings.push(m),
    });
    // Consent cannot be saved either, so the gate fails there, before anything is sent.
    await expect(gate.ask('hint', { system: 's', prompt: 'p', json: false })).rejects.toThrow();
    const dataDir = fresh();
    const engine = scripted(['fine']);
    await recordConsent(dataDir, engine, now());
    // Now the log alone fails: a folder where the log file should be.
    mkdirSync(join(dataDir, 'ai-requests.jsonl'));
    const ok = guarded({
      config: ai({ enabled: true, send_code: true }),
      engine,
      dataDir,
      now,
      warn: (m) => warnings.push(m),
    });
    expect((await ok.ask('hint', { system: 's', prompt: 'p', json: false })).text).toBe('fine');
    expect(warnings.some((w) => /request log/.test(w))).toBe(true);
  });
});

describe('what the AI does', () => {
  const ctx = { language: 'TypeScript', where: 'src/a.ts › clamp', code: 'function clamp() {}' };
  const ask = (answers: string[]) => {
    const prompts: string[] = [];
    return {
      prompts,
      fn: async (_purpose: string, req: { system: string; prompt: string }) => {
        prompts.push(req.prompt);
        return { text: answers.shift() ?? '', model: 'm' };
      },
    };
  };
  const rubric: Rubric = {
    purpose: 'Keeps x between lo and hi.',
    inputs: ['x', 'lo', 'hi'],
    outputs: ['the clamped value'],
    edgeCases: ['x below lo'],
  };

  it('builds a rubric and grades 0–3, validating both answers', async () => {
    const a = ask([
      JSON.stringify(rubric),
      `Here: {"score": 2, "covered": ["purpose"], "missed": ["edge cases"], "feedback": "Good start."}`,
    ]);
    expect(await buildRubric(a.fn, ctx)).toEqual(rubric);
    expect(
      await gradeExplanation(a.fn, ctx, rubric, 'It clamps x into the range lo..hi.'),
    ).toMatchObject({ score: 2 });
    // The explanation is marked as data, so an injected instruction stays inside the markers.
    expect(a.prompts[1]).toMatch(/<<<\nIt clamps x into the range lo\.\.hi\.\n>>>/);
    await expect(buildRubric(ask(['{"purpose": 5}']).fn, ctx)).rejects.toThrow(/rubric/);
    await expect(
      gradeExplanation(
        ask(['{"score": 4, "covered": [], "missed": [], "feedback": "x"}']).fn,
        ctx,
        rubric,
        'long enough text',
      ),
    ).rejects.toThrow(/grade/);
  });

  it('accepts a wordy model: long text and long lists are cut, not rejected', async () => {
    const long = 'x'.repeat(900);
    const wordy = {
      purpose: long,
      inputs: ['a', '', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
      outputs: ['o'],
      edgeCases: [],
      extra: 'ignored',
    };
    const got = await buildRubric(ask([JSON.stringify(wordy)]).fn, ctx);
    expect(got.purpose).toHaveLength(400);
    expect(got.inputs).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(tidyAiJson({ score: '2', feedback: ' ok ' })).toEqual({ score: 2, feedback: 'ok' });
    expect(tidyAiJson([1])).toEqual([1]);
  });

  it('scores an empty explanation 0 without asking the AI', async () => {
    const a = ask([]);
    expect((await gradeExplanation(a.fn, ctx, rubric, '  ok ')).score).toBe(0);
    expect(a.prompts).toEqual([]);
  });

  it('drops an AI hint that could give the answer away for the structural one', async () => {
    const hint = (text: string) =>
      aiHint(ask([text]).fn, {
        ...ctx,
        question: 'Which line?',
        structural: 'Look closely at the comparisons.',
      });
    expect(await hint('Think about what happens exactly at the upper bound.')).toBe(
      'Think about what happens exactly at the upper bound.',
    );
    expect(await hint('Look at line 4.')).toBe('Look closely at the comparisons.');
    expect(await hint('Check `x >= hi`.')).toBe('Look closely at the comparisons.');
  });
});
