// The mutant cache (spec section 10.1, step 6; section 10.6): .naur/cache/mutants/<region>.json.
// Each entry holds an operator ID and a location (the mutation ID), the verdict and test names,
// never mutated source text. The mutant is rebuilt from the original source when it is needed,
// and only for the region text it was verified against (contentHash).
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Region, sha1 } from '@naur/core';
import { z } from 'zod';
import { lineSpan } from './mutate/engine.ts';

export const MUTANTS_CACHE_DIR = '.naur/cache/mutants';
export const MUTANTS_CACHE_VERSION = 1;

const MUTATION_ID = /^[a-z-]+:\d+:\d+:\d+$/;

const MutantRecordSchema = z.strictObject({
  /** Operator, span relative to the region and variant: no source text. */
  id: z.string().regex(MUTATION_ID),
  status: z.enum(['killed', 'rejected', 'survived']),
  /** Tests that failed with the mutant (killed only). */
  failingTests: z.array(z.string()),
  /**
   * What the tested calls returned with this mutant (killed only), by assertion
   * ("<test file>:<line>"), as JSON values: decoys for predict-output drills (section 10.2).
   * Values a call returned, not source text.
   */
  received: z.record(z.string(), z.string()).optional(),
});
export type MutantRecord = z.infer<typeof MutantRecordSchema>;

const RegionMutantsSchema = z.strictObject({
  schemaVersion: z.literal(MUTANTS_CACHE_VERSION),
  regionId: z.string(),
  file: z.string(),
  /**
   * sha1 of the region's exact text when it was verified (regionTextHash). Mutation IDs are
   * offsets into that text, so any change, even whitespace, makes the entry stale.
   */
  textHash: z.string(),
  /** How the unmutated code did: only "passed" regions have verified mutants. */
  baseline: z.enum(['passed', 'failed', 'no-tests']),
  /** Tests that passed on the unmutated code, for the follow-up's decoys. */
  passingTests: z.array(z.string()),
  mutants: z.array(MutantRecordSchema),
  verifiedAt: z.string(),
});
export type RegionMutants = z.infer<typeof RegionMutantsSchema>;

/** Region IDs are hex SHA-1s; anything else must not become a file name. */
function cacheFile(root: string, regionId: string): string {
  if (!/^[0-9a-f]{40}$/.test(regionId)) throw new Error(`Not a region ID: ${regionId}`);
  return join(root, MUTANTS_CACHE_DIR, `${regionId}.json`);
}

/** The hash of a region's exact text (its lines as they are in the file). */
export function regionTextHash(
  source: string,
  region: Pick<Region, 'startLine' | 'endLine'>,
): string {
  const [start, end] = lineSpan(source, region.startLine, region.endLine);
  return sha1(source.slice(start, end));
}

/** The cached entry for a region, if it exists, is valid and matches `textHash`. */
export async function readRegionMutants(
  root: string,
  regionId: string,
  textHash: string,
): Promise<RegionMutants | undefined> {
  try {
    const parsed = RegionMutantsSchema.safeParse(
      JSON.parse(await readFile(cacheFile(root, regionId), 'utf8')),
    );
    return parsed.success && parsed.data.textHash === textHash ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

const DAY = 86_400_000;

/**
 * True if an entry need not be prepared again. Tests that failed or ran nothing are retried
 * the next day (they may have been fixed or added); a region where no mutant was caught is
 * retried after a week (new tests may catch one).
 */
export function isFresh(entry: RegionMutants, now: Date): boolean {
  const age = now.getTime() - Date.parse(entry.verifiedAt);
  if (entry.baseline !== 'passed') return age < DAY;
  if (!entry.mutants.some((m) => m.status === 'killed')) return age < 7 * DAY;
  return true;
}

export async function writeRegionMutants(root: string, entry: RegionMutants): Promise<void> {
  const valid = RegionMutantsSchema.parse(entry);
  const path = cacheFile(root, entry.regionId);
  await mkdir(join(root, MUTANTS_CACHE_DIR), { recursive: true });
  await writeFile(`${path}.${process.pid}.tmp`, `${JSON.stringify(valid)}\n`, 'utf8');
  await rename(`${path}.${process.pid}.tmp`, path);
}
