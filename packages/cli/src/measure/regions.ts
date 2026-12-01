// Regions and call sites per file, cached in .naur/cache/regions.json by the file's content hash
// (spec section 12.1), so a warm `naur status` does not parse unchanged files again.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type LangId, type Region, type RegionExtractor, sha1 } from '@naur/core';
import { z } from 'zod';
import packageJson from '../../package.json' with { type: 'json' };
import { LANGUAGES } from './languages.ts';

export const REGIONS_CACHE_FILE = '.naur/cache/regions.json';
const REGIONS_CACHE_VERSION = 2;

/** A call in a file: the called name (last identifier of the callee) and its line. */
export interface CallSite {
  name: string;
  line: number;
}

export interface FileRegions {
  hash: string;
  lang: LangId;
  /** True for generated code (section 7.1); it then has no regions and no calls. */
  generated: boolean;
  regions: Region[];
  calls: CallSite[];
}

const RegionSchema = z.strictObject({
  id: z.string(),
  file: z.string(),
  lang: z.enum(['ts', 'js', 'python', 'rust', 'go', 'java', 'csharp']),
  kind: z.enum(['function', 'method', 'constructor']),
  name: z.string(),
  qualifiedName: z.string(),
  startLine: z.int(),
  endLine: z.int(),
  contentHash: z.string(),
  loc: z.int(),
});

const CacheSchema = z.strictObject({
  schemaVersion: z.literal(REGIONS_CACHE_VERSION),
  /**
   * What the regions were extracted with: naur's version, the languages' queries and
   * min_region_loc. Any change rebuilds the cache, so cold and warm runs always agree.
   */
  fingerprint: z.string(),
  files: z.record(
    z.string(),
    z.strictObject({
      hash: z.string(),
      lang: RegionSchema.shape.lang,
      generated: z.boolean(),
      regions: z.array(RegionSchema),
      calls: z.array(z.strictObject({ name: z.string(), line: z.int() })),
    }),
  ),
});

/** The called name of a callee expression: `this.repo.save` → save, `pkg::f` → f. */
export function calleeName(text: string): string | undefined {
  // Trailing generic arguments (List<int>, f::<T>) and a Rust macro's "!" are not part of the name.
  const match = /([A-Za-z_$][\w$]*)\s*(?:(?:::)?<[^<>]*>)?\s*!?\s*$/.exec(
    text.replace(/\?\.|!\./g, '.'),
  );
  return match?.[1];
}

/**
 * True for generated code (spec section 7.1): an "@generated" or "DO NOT EDIT" marker in the
 * file's header (its first 10 lines), as protoc, go generate, Relay and others write it.
 */
export function isGenerated(source: string): boolean {
  const header = source.slice(0, 4000).split('\n', 10).join('\n');
  return /@generated\b|DO NOT EDIT/.test(header);
}

/** The cache fingerprint: anything that changes regions or calls for the same file content. */
export function regionsFingerprint(minRegionLoc: number): string {
  const languages = Object.fromEntries(
    Object.entries(LANGUAGES).map(([id, { plugin }]) => [
      id,
      { region: plugin.regionQuery, call: plugin.callQuery, syntax: plugin.syntax },
    ]),
  );
  return sha1(
    JSON.stringify({
      version: packageJson.version,
      minRegionLoc,
      languages,
      callee: calleeName.toString(),
      generated: isGenerated.toString(),
    }),
  );
}

export interface RegionsOptions {
  root: string;
  /** Repo-relative files with their language. */
  files: readonly { file: string; lang: LangId }[];
  minRegionLoc: number;
  /** Read and write .naur/cache/regions.json (default true). */
  useCache?: boolean;
}

async function readCache(root: string, fingerprint: string): Promise<Map<string, FileRegions>> {
  try {
    const parsed = CacheSchema.safeParse(
      JSON.parse(await readFile(join(root, REGIONS_CACHE_FILE), 'utf8')),
    );
    if (parsed.success && parsed.data.fingerprint === fingerprint) {
      return new Map(Object.entries(parsed.data.files));
    }
  } catch {
    // missing or unreadable: rebuilt
  }
  return new Map();
}

/** Regions and calls of every file, from the cache when the content is unchanged. */
export async function extractAll(options: RegionsOptions): Promise<Map<string, FileRegions>> {
  const useCache = options.useCache ?? true;
  const fingerprint = regionsFingerprint(options.minRegionLoc);
  const cached = useCache ? await readCache(options.root, fingerprint) : new Map();
  const extractors = new Map<LangId, Promise<RegionExtractor>>();
  const extractorFor = (lang: LangId) => {
    let extractor = extractors.get(lang);
    if (!extractor) {
      extractor = LANGUAGES[lang].createExtractor();
      extractors.set(lang, extractor);
    }
    return extractor;
  };

  const result = new Map<string, FileRegions>();
  let changed = false;
  for (const { file, lang } of options.files) {
    let source: string;
    try {
      source = await readFile(join(options.root, file), 'utf8');
    } catch {
      continue;
    }
    const hash = sha1(source);
    const hit = cached.get(file);
    if (hit && hit.hash === hash && hit.lang === lang) {
      result.set(file, hit);
      continue;
    }
    changed = true;
    if (isGenerated(source)) {
      result.set(file, { hash, lang, generated: true, regions: [], calls: [] });
      continue;
    }
    const extractor = await extractorFor(lang);
    const analysis = extractor.analyse(file, source, LANGUAGES[lang].plugin.callQuery, {
      minRegionLoc: options.minRegionLoc,
    });
    const calls: CallSite[] = [];
    for (const capture of analysis.captures) {
      if (capture.name !== 'callee') continue;
      const name = calleeName(capture.text);
      if (name) calls.push({ name, line: capture.line });
    }
    result.set(file, { hash, lang, generated: false, regions: analysis.regions, calls });
  }
  // Files that are gone (or could not be read) drop out of the cache.
  if ([...cached.keys()].some((file) => !result.has(file))) changed = true;

  if (useCache && changed) {
    const files = Object.fromEntries([...result].sort(([a], [b]) => (a < b ? -1 : 1)));
    const text = `${JSON.stringify({ schemaVersion: REGIONS_CACHE_VERSION, fingerprint, files })}\n`;
    await mkdir(join(options.root, '.naur', 'cache'), { recursive: true });
    const target = join(options.root, REGIONS_CACHE_FILE);
    await writeFile(`${target}.${process.pid}.tmp`, text, 'utf8');
    await rename(`${target}.${process.pid}.tmp`, target);
  }
  return result;
}
