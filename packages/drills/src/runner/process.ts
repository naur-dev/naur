// Running a test command: program resolution, a timeout and cancellation that kill the whole
// process tree, and captured output. Commands come only from detection or config (spec
// section 13, rule 6).
import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { delimiter, extname, isAbsolute, join } from 'node:path';
import { z } from 'zod';

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** True if the run was cancelled through the signal. */
  aborted: boolean;
}

/** Output beyond this is dropped; a run that prints more is unusual for a related test run. */
const MAX_OUTPUT = 64 * 1024 * 1024;

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** The full path of a program on PATH (with PATHEXT on Windows), or undefined. */
export async function findProgram(
  program: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): Promise<string | undefined> {
  const extensions =
    platform === 'win32'
      ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean)]
      : [''];
  if (isAbsolute(program) || program.includes('/') || program.includes('\\')) {
    for (const ext of extensions) if (await exists(program + ext)) return program + ext;
    return undefined;
  }
  const dirs = (env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : delimiter);
  for (const dir of dirs.filter(Boolean)) {
    // On Windows a name without an extension is not runnable; try the PATHEXT ones first.
    for (const ext of platform === 'win32' ? [...extensions.slice(1), ''] : extensions) {
      const candidate = join(dir, program + ext);
      if (await exists(candidate)) return candidate;
    }
  }
  return undefined;
}

const PackageManifestSchema = z.looseObject({
  bin: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
});

/** The JavaScript entry of an npm package's bin (node_modules/<pkg>/package.json "bin"). */
export async function nodePackageBin(root: string, pkg: string): Promise<string | undefined> {
  const dir = join(root, 'node_modules', pkg);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  } catch {
    return undefined;
  }
  const parsed = PackageManifestSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const bin = typeof parsed.data.bin === 'string' ? parsed.data.bin : parsed.data.bin?.[pkg];
  return bin ? join(dir, bin) : undefined;
}

/** An argument cmd.exe cannot be given safely (quotes, variables, escapes, operators). */
export class UnsafeArgumentError extends Error {
  override readonly name = 'UnsafeArgumentError';
  constructor(arg: string, program: string) {
    super(
      `Cannot pass the argument ${JSON.stringify(arg)} to ${program}: on Windows it runs through ` +
        'cmd.exe, which would interpret its quotes or special characters. Remove them from ' +
        '[tests].command in .naur/config.toml.',
    );
  }
}

/** cmd.exe command line for a .cmd or .bat program; refuses arguments it would interpret. */
export function cmdLine(program: string, args: readonly string[]): string {
  for (const arg of [program, ...args]) {
    if (/["%^&|<>!\r\n]/.test(arg)) throw new UnsafeArgumentError(arg, program);
  }
  return `"${[program, ...args].map((a) => (/[\s()]/.test(a) ? `"${a}"` : a)).join(' ')}"`;
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

/**
 * Runs a program with a timeout. On timeout or cancellation the whole process tree is killed.
 * A .cmd or .bat program (mvn.cmd, gradle.bat) runs through cmd.exe, as Windows requires.
 */
export function runProcess(
  program: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal },
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      resolve({ exitCode: -1, stdout: '', stderr: '', timedOut: false, aborted: true });
      return;
    }
    const viaCmd = process.platform === 'win32' && /^\.(cmd|bat)$/i.test(extname(program));
    let line: string | undefined;
    try {
      line = viaCmd ? cmdLine(program, args) : undefined;
    } catch (error) {
      reject(error);
      return;
    }
    const child =
      line !== undefined
        ? spawn(options.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', line], {
            cwd: options.cwd,
            env: options.env,
            windowsVerbatimArguments: true,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          })
        : spawn(program, [...args], {
            cwd: options.cwd,
            env: options.env,
            windowsHide: true,
            // Its own process group on POSIX, so the whole tree can be killed.
            detached: process.platform !== 'win32',
            stdio: ['ignore', 'pipe', 'pipe'],
          });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    // Decoded as a stream, so a character split between chunks is not corrupted.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, options.timeoutMs);
    const onAbort = () => {
      aborted = true;
      killTree(child.pid);
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };
    child.on('error', (error) => {
      done();
      reject(error);
    });
    child.on('close', (code) => {
      done();
      resolve({ exitCode: code ?? -1, stdout, stderr, timedOut, aborted });
    });
  });
}
