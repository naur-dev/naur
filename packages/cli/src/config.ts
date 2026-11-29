// File and environment access for settings, kept at the edge so @naur/core stays pure.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_CONFIG, type NaurConfig, type PlatformInfo, parseConfig } from '@naur/core';

/** Reads <root>/.naur/config.toml. A missing file gives DEFAULT_CONFIG. */
export async function loadConfig(root: string): Promise<NaurConfig> {
  let text: string;
  try {
    text = await readFile(join(root, '.naur', 'config.toml'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return DEFAULT_CONFIG;
    throw error;
  }
  return parseConfig(text, '.naur/config.toml');
}

/** The running platform, for dataDir and repoDataDir. */
export function currentPlatform(): PlatformInfo {
  return { platform: process.platform, env: process.env, home: homedir() };
}
