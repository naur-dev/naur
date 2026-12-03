// Background preparation (spec section 11): at the start of every drill session, `naur
// prepare` starts on its own to verify drills for the next sessions, unless one is already
// running. It is recorded in <personal data dir>/prepare.json, so two sessions never start
// two. A record whose process is gone, or older than a few hours (its process ID may belong
// to another program by now), is ignored.
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { processAlive } from './lock.ts';

export const PREPARE_RECORD_FILE = 'prepare.json';
/** After this long a record is stale whatever its process ID says. */
export const PREPARE_RECORD_MAX_AGE_MS = 6 * 60 * 60 * 1000;

const RecordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  pid: z.int().positive(),
  startedAt: z.iso.datetime({ offset: true }),
});

/** True if the recorded background prepare still runs. */
export async function prepareRunning(
  dir: string,
  now: Date,
  alive: (pid: number) => boolean = processAlive,
): Promise<boolean> {
  try {
    const parsed = RecordSchema.safeParse(
      JSON.parse(await readFile(join(dir, PREPARE_RECORD_FILE), 'utf8')),
    );
    if (!parsed.success) return false;
    const age = now.getTime() - Date.parse(parsed.data.startedAt);
    return age >= 0 && age < PREPARE_RECORD_MAX_AGE_MS && alive(parsed.data.pid);
  } catch {
    return false;
  }
}

/**
 * argv[1] when it is naur's own entry point: bin/naur.mjs, bin/naur.ts from source, or the
 * "naur" link a package manager puts on PATH.
 */
export function naurScript(argv1: string | undefined): string | undefined {
  return argv1 && /(?:^|[\\/])naur(?:\.(?:mjs|cjs|js|ts))?$/.test(argv1) ? argv1 : undefined;
}

/**
 * Starts `naur prepare --sessions 3` detached, with this same naur (its script and Node
 * flags), unless one runs already. It works on its own and cleans up its own worktrees.
 * Returns the started process ID, or undefined when none was started.
 */
export async function startBackgroundPrepare(options: {
  root: string;
  dir: string;
  env: NodeJS.ProcessEnv;
  now: Date;
  script?: string | undefined;
}): Promise<number | undefined> {
  // Only naur's own entry point is started again: inside a test runner or another program that
  // loaded naur as a library, argv[1] is that program, which must never be started.
  const script = options.script ?? naurScript(process.argv[1]);
  if (!script || (await prepareRunning(options.dir, options.now))) return undefined;
  const child = spawn(
    process.execPath,
    [...process.execArgv, script, 'prepare', '--sessions', '3', '--quiet'],
    { cwd: options.root, env: options.env, stdio: 'ignore', detached: true, windowsHide: true },
  );
  child.on('error', () => {});
  child.unref();
  if (!child.pid) return undefined;
  const record = { schemaVersion: 1, pid: child.pid, startedAt: options.now.toISOString() };
  await mkdir(options.dir, { recursive: true }).catch(() => {});
  await writeFile(
    join(options.dir, PREPARE_RECORD_FILE),
    `${JSON.stringify(record)}\n`,
    'utf8',
  ).catch(() => {});
  return child.pid;
}
