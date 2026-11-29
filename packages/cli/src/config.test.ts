import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigError, DEFAULT_CONFIG } from '@naur/core';
import { afterAll, describe, expect, it } from 'vitest';
import { currentPlatform, loadConfig } from './config.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-cli-config-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('loadConfig', () => {
  it('reads .naur/config.toml, or gives the defaults when it is missing', async () => {
    const repo = join(work, 'repo');
    mkdirSync(join(repo, '.naur'), { recursive: true });
    expect(await loadConfig(repo)).toEqual(DEFAULT_CONFIG);
    writeFileSync(
      join(repo, '.naur', 'config.toml'),
      'schema_version = 1\n[drills]\nnew_per_day = 9\n',
    );
    expect((await loadConfig(repo)).drills.new_per_day).toBe(9);
    writeFileSync(join(repo, '.naur', 'config.toml'), 'schema_version = 1\n[drills]\nnope = 1\n');
    await expect(loadConfig(repo)).rejects.toThrow(ConfigError);
    await expect(loadConfig(repo)).rejects.toThrow(/\.naur\/config\.toml/);
  });

  it('describes the running platform', () => {
    expect(currentPlatform()).toEqual({
      platform: process.platform,
      env: process.env,
      home: homedir(),
    });
  });
});
