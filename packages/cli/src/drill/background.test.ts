import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  naurScript,
  PREPARE_RECORD_FILE,
  PREPARE_RECORD_MAX_AGE_MS,
  prepareRunning,
  startBackgroundPrepare,
} from './background.ts';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const fresh = () => mkdtempSync(join(tmpdir(), 'naur-bg-'));
const record = (dir: string, startedAt: string, pid = 4242) =>
  writeFileSync(
    join(dir, PREPARE_RECORD_FILE),
    JSON.stringify({ schemaVersion: 1, pid, startedAt }),
  );

describe('background prepare (section 11)', () => {
  it('knows a recorded run is going only while its process lives and the record is recent', async () => {
    const dir = fresh();
    expect(await prepareRunning(dir, NOW, () => true)).toBe(false);
    record(dir, NOW.toISOString());
    expect(await prepareRunning(dir, NOW, () => true)).toBe(true);
    expect(await prepareRunning(dir, NOW, () => false)).toBe(false);
    // Hours later the process ID may belong to another program: stale.
    const later = new Date(NOW.getTime() + PREPARE_RECORD_MAX_AGE_MS + 1);
    expect(await prepareRunning(dir, later, () => true)).toBe(false);
    // A record that is not valid is ignored.
    writeFileSync(join(dir, PREPARE_RECORD_FILE), '12345\n');
    expect(await prepareRunning(dir, NOW, () => true)).toBe(false);
  });

  it('starts a detached run and records it, but never a second one', async () => {
    const dir = fresh();
    // A script that exits at once stands in for naur.
    const script = join(dir, 'fake-naur.mjs');
    writeFileSync(script, 'process.exit(0);\n');
    const pid = await startBackgroundPrepare({
      root: dir,
      dir,
      env: process.env,
      now: new Date(),
      script,
    });
    expect(pid).toBeGreaterThan(0);
    const saved = JSON.parse(readFileSync(join(dir, PREPARE_RECORD_FILE), 'utf8'));
    expect(saved).toMatchObject({ schemaVersion: 1, pid });
    record(dir, new Date().toISOString(), process.pid);
    expect(
      await startBackgroundPrepare({ root: dir, dir, env: process.env, now: new Date(), script }),
    ).toBeUndefined();
  });

  it("starts only naur's own entry point, never the program that loaded naur", async () => {
    expect(naurScript('/repo/packages/cli/src/bin/naur.ts')).toBe(
      '/repo/packages/cli/src/bin/naur.ts',
    );
    expect(naurScript('C:\\npm\\node_modules\\naur-cli\\dist\\bin\\naur.mjs')).toBeDefined();
    expect(naurScript('/usr/local/bin/naur')).toBe('/usr/local/bin/naur');
    expect(naurScript('/repo/node_modules/vitest/vitest.mjs')).toBeUndefined();
    expect(naurScript('/repo/node_modules/.bin/notnaur')).toBeUndefined();
    expect(naurScript(undefined)).toBeUndefined();
    // Under the test runner, nothing is started.
    const dir = fresh();
    expect(
      await startBackgroundPrepare({ root: dir, dir, env: process.env, now: new Date() }),
    ).toBeUndefined();
  });
});
