// The drill lock (spec section 10.6): while a drill is open, naur keeps
// <data dir>/active-drill.lock, and the Claude Code skill and the AGENTS.md snippet tell agents
// to refuse to help while it exists. One drill at a time: a lock whose process is gone (a
// crash) is replaced; a live one refuses the second session.
import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { CliError } from '../errors.ts';

export const DRILL_LOCK_FILE = 'active-drill.lock';

const LockSchema = z.strictObject({
  schemaVersion: z.literal(1),
  pid: z.int().positive(),
  startedAt: z.string(),
});

/** True if a process with this ID is running (EPERM: it runs as someone else). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export interface DrillLock {
  path: string;
  /** Removes the lock (only if it is still ours). Safe to call twice. */
  release(): Promise<void>;
}

/** Takes the drill lock in `dir`, or throws when another drill is open. */
export async function acquireDrillLock(
  dir: string,
  now: Date,
  pid = process.pid,
  alive: (pid: number) => boolean = processAlive,
): Promise<DrillLock> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, DRILL_LOCK_FILE);
  const body = `${JSON.stringify({ schemaVersion: 1, pid, startedAt: now.toISOString() })}\n`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await createWhole(path, body);
      let released = false;
      return {
        path,
        release: async () => {
          if (released) return;
          released = true;
          const current = await readLock(path);
          if (current?.pid === pid) await rm(path, { force: true });
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const existing = await readLock(path);
      if (existing && existing.pid !== pid && alive(existing.pid)) {
        throw new CliError(
          `Another drill is open (process ${existing.pid}, started ${existing.startedAt}). ` +
            `Finish it first, or delete ${path} if that process is gone.`,
        );
      }
      // Left by a crashed run (or unreadable): replace it.
      await rm(path, { force: true });
    }
  }
  throw new CliError(`Could not create the drill lock ${path}.`);
}

/**
 * Creates `path` holding `body`, failing with EEXIST if it exists. The file appears whole: it
 * is written under a temporary name and hard-linked into place, so another drill never reads
 * a half-written lock and takes it for a stale one. Where hard links are not supported, it
 * falls back to an exclusive create.
 */
async function createWhole(path: string, body: string): Promise<void> {
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temp, body, 'utf8');
  try {
    await link(temp, path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'ENOSYS') throw error;
    const handle = await open(path, 'wx');
    try {
      await handle.writeFile(body, 'utf8');
    } finally {
      await handle.close();
    }
  } finally {
    await rm(temp, { force: true });
  }
}

async function readLock(path: string): Promise<z.infer<typeof LockSchema> | undefined> {
  try {
    const parsed = LockSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * True while a drill is open: the lock exists and its process is running (section 10.6). Used
 * by naur mcp to refuse function details to agents during a drill.
 */
export async function drillOpen(
  dir: string,
  alive: (pid: number) => boolean = processAlive,
): Promise<boolean> {
  const lock = await readLock(join(dir, DRILL_LOCK_FILE));
  return lock !== undefined && alive(lock.pid);
}
