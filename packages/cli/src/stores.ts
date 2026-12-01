// Reading and writing the personal JSONL stores in <data-dir>/naur/<repo-id>/ (spec section 12.1).
// Records are parsed and migrated by @naur/core; this file does the file access. Before a
// migrated file is rewritten, the old file is kept as a backup.
import { appendFile, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { firstCommitSha, type GitRunner, remoteUrl } from '@naur/attribution';
import {
  type ParsedStore,
  type PlatformInfo,
  parseStore,
  repoDataDir,
  repoId,
  STORES,
  type StoreName,
  serialiseRecord,
} from '@naur/core';
import type { z } from 'zod';

type RecordOf<N extends StoreName> = z.infer<(typeof STORES)[N]['schema']>;

/** The personal data folder of a repository. */
export async function personalDataDir(git: GitRunner, platform: PlatformInfo): Promise<string> {
  const [first, remote] = await Promise.all([firstCommitSha(git), remoteUrl(git)]);
  return repoDataDir(repoId(first ?? '', remote), platform);
}

/** Reads a store; a missing file is empty. A migrated file is backed up and rewritten. */
export async function readStore<N extends StoreName>(
  dir: string,
  name: N,
): Promise<ParsedStore<RecordOf<N>>> {
  const path = join(dir, STORES[name].file);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { records: [], invalidLines: [], migrated: false };
    }
    throw error;
  }
  const parsed = parseStore(name, text);
  if (parsed.migrated) {
    await copyFile(path, `${path}.v${STORES[name].version - 1}.bak`);
    const body = parsed.records.map((r) => `${serialiseRecord(r)}\n`).join('');
    await writeFile(`${path}.tmp`, body, 'utf8');
    await rename(`${path}.tmp`, path);
  }
  return parsed;
}

/** Appends one record (validated against the store's schema first). */
export async function appendRecord<N extends StoreName>(
  dir: string,
  name: N,
  record: RecordOf<N>,
): Promise<void> {
  STORES[name].schema.parse(record);
  await mkdir(dir, { recursive: true });
  await appendFile(join(dir, STORES[name].file), `${serialiseRecord(record)}\n`, 'utf8');
}
