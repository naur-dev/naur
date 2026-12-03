import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliError } from '../errors.ts';
import { acquireDrillLock, DRILL_LOCK_FILE } from './lock.ts';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const fresh = () => mkdtempSync(join(tmpdir(), 'naur-lock-'));

describe('the drill lock (section 10.6)', () => {
  it('exists while a drill is open and is removed after', async () => {
    const dir = fresh();
    const lock = await acquireDrillLock(dir, NOW, 4242, () => true);
    const path = join(dir, DRILL_LOCK_FILE);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      schemaVersion: 1,
      pid: 4242,
      startedAt: NOW.toISOString(),
    });
    await lock.release();
    await lock.release();
    expect(existsSync(path)).toBe(false);
  });

  it('refuses a second drill while the first one runs', async () => {
    const dir = fresh();
    await acquireDrillLock(dir, NOW, 1111, () => true);
    await expect(acquireDrillLock(dir, NOW, 2222, () => true)).rejects.toThrow(CliError);
    await expect(acquireDrillLock(dir, NOW, 2222, () => true)).rejects.toThrow(/process 1111/);
  });

  it('replaces a lock left by a process that is gone, or one it cannot read', async () => {
    const dir = fresh();
    await acquireDrillLock(dir, NOW, 1111, () => true);
    const lock = await acquireDrillLock(dir, NOW, 2222, (pid) => pid !== 1111);
    expect(JSON.parse(readFileSync(lock.path, 'utf8')).pid).toBe(2222);
    writeFileSync(lock.path, 'garbage');
    const again = await acquireDrillLock(dir, NOW, 3333, () => true);
    expect(JSON.parse(readFileSync(again.path, 'utf8')).pid).toBe(3333);
  });

  it('never removes a lock that is no longer its own', async () => {
    const dir = fresh();
    const first = await acquireDrillLock(dir, NOW, 1111, () => false);
    await acquireDrillLock(dir, NOW, 2222, (pid) => pid !== 1111);
    await first.release();
    expect(existsSync(join(dir, DRILL_LOCK_FILE))).toBe(true);
  });
});

describe('processAlive', () => {
  it('sees this process and not one that has exited', async () => {
    const { processAlive } = await import('./lock.ts');
    expect(processAlive(process.pid)).toBe(true);
    const { spawnSync } = await import('node:child_process');
    const gone = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid as number;
    expect(processAlive(gone)).toBe(false);
  });
});

describe('two drills starting at the same moment', () => {
  it('lets exactly one take the lock, and leaves no temporary files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'naur-lock-race-'));
    const results = await Promise.allSettled(
      [1, 2, 3, 4, 5, 6].map((pid) => acquireDrillLock(dir, NOW, pid, () => true)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(dir)).toEqual([DRILL_LOCK_FILE]);
  });
});

describe('drillOpen', () => {
  it('is true only while a lock of a running process exists', async () => {
    const { drillOpen } = await import('./lock.ts');
    const dir = fresh();
    expect(await drillOpen(dir)).toBe(false);
    const lock = await acquireDrillLock(dir, NOW, 4242, () => true);
    expect(await drillOpen(dir, () => true)).toBe(true);
    expect(await drillOpen(dir, () => false)).toBe(false);
    await lock.release();
    expect(await drillOpen(dir, () => true)).toBe(false);
  });
});
