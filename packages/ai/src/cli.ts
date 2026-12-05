// AI command-line tools already installed on the machine, used as engines with their own login
// (Phase 10). Each runs:
//   - in an empty temporary folder, never the repository, so its file tools find no project
//     files there (some tools can still read elsewhere on the disk: see PROGRESS.md);
//   - with its tools off or read-only, and without a shell (the prompt holds code);
//   - with a timeout; its whole process tree is killed when it runs out.
// The flags were checked against each tool's own documentation or source (PROGRESS.md).
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { AiEngineId } from '@naur/core';
import { extractJson } from './api.ts';
import { type AiEngine, AiError, type AiRequest, type AiResponse, ENGINE_LABELS } from './types.ts';

export type CliEngineId = Extract<
  AiEngineId,
  'claude-code' | 'codex' | 'gemini-cli' | 'opencode' | 'copilot-cli'
>;

/** The program each CLI engine runs. */
export const CLI_BINARIES: Record<CliEngineId, string> = {
  'claude-code': 'claude',
  codex: 'codex',
  'gemini-cli': 'gemini',
  opencode: 'opencode',
  'copilot-cli': 'copilot',
};

/**
 * Tools that keep each prompt in a session history on disk, with no documented way to turn it
 * off. naur never sends them a planted bug (CLAUDE.md rule 2): see sessionAi in the CLI.
 * Claude Code (--no-session-persistence) and Codex (--ephemeral) keep nothing.
 */
export const KEEPS_PROMPTS: Record<CliEngineId, boolean> = {
  'claude-code': false,
  codex: false,
  'gemini-cli': true,
  opencode: true,
  'copilot-cli': true,
};

/** Windows' command line is at most 32,767 characters: keep the prompt well under it. */
export const MAX_PROMPT_CHARS = 24_000;

interface Invocation {
  args: string[];
  /** A file the tool writes its answer to, when it does (Codex). */
  outputFile?: string;
  /** Reads the answer from the tool's output. */
  read(stdout: string, outputFile: string | undefined): string;
}

/** The prompt sent to tools without a separate system prompt flag. */
const combined = (r: AiRequest) => `${r.system}\n\n${r.prompt}`;

/**
 * For tools whose answer is read from their printed output, a text answer is asked between
 * markers, so a banner or status line the tool prints is never taken for the answer.
 */
const marked = (r: AiRequest) =>
  r.json
    ? combined(r)
    : `${combined(r)}\n\nWrite only your answer, between a line <answer> and a line </answer>.`;

/** The answer between the markers (the last pair), else the last paragraph of the output. */
export function answerFrom(stdout: string, json: boolean): string {
  if (json) return stdout;
  // Found with indexOf, not a regular expression: the output is the tool's, of any size and
  // shape, and must never make naur slow.
  const end = stdout.lastIndexOf('</answer>');
  const start = end === -1 ? -1 : stdout.lastIndexOf('<answer>', end);
  if (start !== -1) return stdout.slice(start + '<answer>'.length, end).trim();
  const paragraphs = stdout
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n[ \t]*\n/);
  return (paragraphs.at(-1) ?? '').trim();
}

const claudeResult = (stdout: string) => {
  const parsed = extractJson(stdout) as { result?: unknown };
  if (typeof parsed.result !== 'string') throw new AiError('Claude Code gave no result.');
  return parsed.result;
};

/** How each tool is asked a question with its tools off (documented flags only). */
export function invocation(
  id: CliEngineId,
  request: AiRequest,
  model: string,
  work: string,
): Invocation {
  const m = (flag: string) => (model ? [flag, model] : []);
  switch (id) {
    case 'claude-code':
      // -p: print mode; nothing saved to disk; --tools "": no built-in tools; no MCP tools.
      return {
        args: [
          '-p',
          request.prompt,
          '--no-session-persistence',
          '--output-format',
          'json',
          '--tools',
          '',
          '--disallowedTools',
          'mcp__*',
          '--system-prompt',
          request.system,
          ...m('--model'),
        ],
        read: claudeResult,
      };
    case 'codex': {
      // exec: non-interactive; read-only sandbox; no session files; answer written to a file.
      const outputFile = join(work, 'answer.txt');
      return {
        args: [
          'exec',
          '--sandbox',
          'read-only',
          '--skip-git-repo-check',
          '--ephemeral',
          '--color',
          'never',
          '-o',
          outputFile,
          ...m('-m'),
          combined(request),
        ],
        outputFile,
        read: (stdout, file) => file ?? stdout,
      };
    }
    case 'gemini-cli':
      // -p: headless; plan mode is read-only. Gemini CLI turns plan mode off in a folder it does
      // not trust, and refuses to run headless there: --skip-trust trusts only the current
      // folder, for this run, and that is naur's empty temporary folder.
      return {
        args: ['-p', marked(request), '--approval-mode', 'plan', '--skip-trust', ...m('-m')],
        read: (stdout) => answerFrom(stdout, request.json),
      };
    case 'opencode':
      // run: one message; the built-in "plan" agent cannot edit files.
      return {
        args: ['run', marked(request), '--agent', 'plan', ...m('-m')],
        read: (stdout) => answerFrom(stdout, request.json),
      };
    case 'copilot-cli':
      // -p: non-interactive; -s: only the answer; shell commands and file writes denied.
      return {
        args: [
          '-p',
          marked(request),
          '-s',
          '--no-color',
          '--deny-tool',
          'shell',
          '--deny-tool',
          'write',
          ...m('--model'),
        ],
        read: (stdout) => answerFrom(stdout, request.json),
      };
  }
}

/**
 * The program to start for a found binary. An npm-installed CLI on Windows is a .cmd shim, and
 * cmd.exe would read quotes and % in the prompt as commands: the program the shim starts runs
 * directly instead, with no shell. A JavaScript entry point runs with node; a native program
 * the shim points to (OpenCode's npm package ships an .exe) runs as it is. Anything that is
 * not a shim runs as it is.
 */
export async function launchTarget(
  path: string,
  nodePath = process.execPath,
): Promise<{ command: string; prefix: string[] }> {
  if (!/\.(cmd|bat)$/i.test(path)) return { command: path, prefix: [] };
  const shim = await readFile(path, 'utf8').catch(() => '');
  // npm and pnpm shims: "%dp0%\node_modules\pkg\bin.js", "%~dp0\..\pkg\bin.js" or
  // "%dp0%\..\pkg\bin\tool.exe".
  // npm shims also name "%dp0%\node.exe", the Node they prefer when it is there: that is the
  // runner, not the tool. A JavaScript entry point wins; else a native program other than node.
  const found = [...shim.matchAll(/"%(?:~)?dp0%?\\?([^"%]+?\.(?:c?js|mjs|exe))"/gi)].map(
    (m) => m[1] as string,
  );
  const entry =
    found.find((f) => /\.(?:c?js|mjs)$/i.test(f)) ??
    found.find((f) => !/(?:^|[\\/])node\.exe$/i.test(f));
  if (entry === undefined) {
    throw new AiError(
      `${path} is a command script naur cannot run safely. Set [ai].cli_paths to the tool's .exe or .js.`,
    );
  }
  // The shim writes Windows separators; on other systems they are not separators at all.
  const target = resolve(dirname(path), ...entry.split(/[\\/]/));
  if (/\.exe$/i.test(target)) return { command: target, prefix: [] };
  return { command: nodePath, prefix: [target] };
}

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

/**
 * Runs a program without a shell. On timeout or abort its whole process tree is killed (a
 * process group on POSIX, taskkill /T on Windows) and the call settles at once, even when a
 * grandchild still holds the output pipes.
 */
export function runProgram(
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal },
): Promise<RunResult> {
  return new Promise((done, fail) => {
    const posix = process.platform !== 'win32';
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      // Its own process group on POSIX, so the whole tree can be killed at once.
      detached: posix,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      killTree();
      settle(() => fail(new AiError('Stopped.')));
    };
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      finish();
    };
    const killTree = () => {
      if (child.pid === undefined) return;
      if (posix) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      } else {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on(
          'error',
          () => {},
        );
      }
      child.stdout.destroy();
      child.stderr.destroy();
    };
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdout += d;
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      stderr += d;
    });
    timer = setTimeout(() => {
      killTree();
      settle(() =>
        fail(
          new AiError(
            `The AI tool took longer than ${options.timeoutMs / 1000} s and was stopped.`,
          ),
        ),
      );
    }, options.timeoutMs);
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (error) => {
      settle(() => fail(new AiError(`Could not start ${command}: ${error.message}`)));
    });
    child.on('close', (code) => settle(() => done({ stdout, stderr, code })));
  });
}

/** A tool's message without terminal colour codes, which would show as "[31m" in naur's. */
export function plainText(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escape sequences start with ESC.
  return text.replace(/\u001B\[[0-9;?]*[A-Za-z]/g, '');
}

/** An installed AI CLI as an engine. */
export function cliEngine(options: {
  id: CliEngineId;
  /** Where the tool is (from detection or [ai].cli_paths). */
  path: string;
  model?: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
}): AiEngine {
  const label = ENGINE_LABELS[options.id];
  const model = options.model ?? '';
  return {
    id: options.id,
    kind: 'cli',
    label,
    model,
    keepsPrompts: KEEPS_PROMPTS[options.id],
    destination: `${label.replace(/ \(CLI\)$/, '')}'s AI service`,
    async complete(request: AiRequest, signal?: AbortSignal): Promise<AiResponse> {
      if (request.system.length + request.prompt.length > MAX_PROMPT_CHARS) {
        throw new AiError(
          `This function is too long to send to ${label} (over ${MAX_PROMPT_CHARS} characters).`,
        );
      }
      // An empty folder of its own: the tool sees no project files.
      const work = await mkdtemp(join(tmpdir(), 'naur-ai-'));
      try {
        const call = invocation(options.id, request, model, work);
        const target = await launchTarget(options.path);
        const result = await runProgram(target.command, [...target.prefix, ...call.args], {
          cwd: work,
          env: options.env ?? process.env,
          timeoutMs: options.timeoutMs,
          ...(signal ? { signal } : {}),
        });
        if (result.code !== 0) {
          const why = plainText(result.stderr || result.stdout)
            .trim()
            .split('\n')
            .slice(-3)
            .join(' ')
            .slice(0, 300);
          throw new AiError(`${label} failed (exit ${result.code}): ${why || 'no message'}`);
        }
        const file = call.outputFile
          ? await readFile(call.outputFile, 'utf8').catch(() => undefined)
          : undefined;
        const text = call.read(result.stdout, file).trim();
        if (!text) throw new AiError(`${label} gave an empty answer.`);
        return { text, model: model || 'default' };
      } finally {
        // On Windows a just-killed tool can hold its folder for a moment: retry, and never
        // let cleanup hide the real result (the folder is empty or holds only the answer).
        await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
          () => {},
        );
      }
    },
  };
}
