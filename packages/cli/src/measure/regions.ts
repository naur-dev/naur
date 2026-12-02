// Regions and call sites per file, cached in .naur/cache/regions.json by the file's content hash
// (spec section 12.1), so a warm `naur status` does not parse unchanged files again.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ASSERTION_LOGIC,
  type CallSite,
  callsInMacroArgs,
  findLiteralAssertions,
  IMPORT_LOGIC,
  type ImportBinding,
  type LangId,
  type LiteralAssertion,
  LiteralValueSchema,
  type LocalBinding,
  parseImport,
  type Region,
  type RegionExtractor,
  sha1,
  splitCallee,
} from '@naur/core';
import { z } from 'zod';
import packageJson from '../../package.json' with { type: 'json' };
import { LANGUAGES } from './languages.ts';

export const REGIONS_CACHE_FILE = '.naur/cache/regions.json';
const REGIONS_CACHE_VERSION = 4;

export type { CallSite };

export interface FileRegions {
  hash: string;
  lang: LangId;
  /** True for generated code (section 7.1); it then has no regions and no calls. */
  generated: boolean;
  regions: Region[];
  calls: CallSite[];
  /** What the file imports, for call resolution (section 10.3). */
  imports: ImportBinding[];
  /** Parameters and locals by line, so a local never resolves to a function (section 10.3). */
  locals: LocalBinding[];
  /** The Java package or C# namespaces the file declares. */
  namespaces: string[];
  /** Literal assertions in a test file (section 10.2). */
  assertions: LiteralAssertion[];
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
      calls: z.array(
        z.strictObject({ name: z.string(), qualifier: z.string().optional(), line: z.int() }),
      ),
      imports: z.array(
        z.strictObject({
          local: z.string(),
          imported: z.string().optional(),
          kind: z.enum(['named', 'namespace']),
          module: z.string(),
        }),
      ),
      locals: z.array(z.strictObject({ name: z.string(), line: z.int() })),
      namespaces: z.array(z.string()),
      assertions: z.array(
        z.strictObject({
          line: z.int(),
          test: z.string(),
          call: z.string(),
          callee: z.strictObject({ name: z.string(), qualifier: z.string().optional() }),
          args: z.array(LiteralValueSchema),
          expected: LiteralValueSchema,
          expectedText: z.string(),
        }),
      ),
    }),
  ),
});

/** The called name of a callee expression: `this.repo.save` → save, `pkg::f` → f. */
export function calleeName(text: string): string | undefined {
  return splitCallee(text)?.name;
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
      {
        region: plugin.regionQuery,
        call: plugin.callQuery,
        imports: plugin.importQuery,
        scope: plugin.scopeQuery,
        asserts: plugin.literalAssertQueries,
        syntax: plugin.syntax,
      },
    ]),
  );
  return sha1(
    JSON.stringify({
      version: packageJson.version,
      minRegionLoc,
      languages,
      callee: splitCallee.toString(),
      macroCalls: callsInMacroArgs.toString(),
      imports: IMPORT_LOGIC,
      assertions: ASSERTION_LOGIC,
      generated: isGenerated.toString(),
    }),
  );
}

export interface RegionsOptions {
  root: string;
  /** Repo-relative files with their language. */
  files: readonly { file: string; lang: LangId; isTest?: boolean }[];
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
      // JSON has no undefined, so zod's "optional" fields are absent, as FileRegions expects.
      return new Map(Object.entries(parsed.data.files)) as unknown as Map<string, FileRegions>;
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
  for (const { file, lang, isTest = false } of options.files) {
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
      result.set(file, {
        hash,
        lang,
        generated: true,
        regions: [],
        calls: [],
        imports: [],
        locals: [],
        namespaces: [],
        assertions: [],
      });
      continue;
    }
    const extractor = await extractorFor(lang);
    const { plugin } = LANGUAGES[lang];
    const analysis = extractor.analyseAll(
      file,
      source,
      [plugin.callQuery, plugin.importQuery, plugin.scopeQuery],
      {
        minRegionLoc: options.minRegionLoc,
      },
    );
    const calls: CallSite[] = [];
    for (const capture of analysis.captures[0] ?? []) {
      if (capture.name === 'macro.args') {
        // Rust keeps a macro's arguments as plain tokens: find the calls in their text.
        calls.push(...callsInMacroArgs(capture.text, capture.line));
        continue;
      }
      if (capture.name !== 'callee') continue;
      const split = splitCallee(capture.text);
      if (split) calls.push({ ...split, line: capture.line });
    }
    const imports: ImportBinding[] = [];
    const namespaces: string[] = [];
    for (const capture of analysis.captures[1] ?? []) {
      if (capture.name === 'import') imports.push(...parseImport(lang, capture.text));
      else if (capture.name === 'namespace') namespaces.push(capture.text.replace(/\s+/g, ''));
    }
    const locals: LocalBinding[] = (analysis.captures[2] ?? [])
      .filter((c) => c.name === 'local')
      .map((c) => ({ name: c.text, line: c.line }));
    // Literal assertions, for predict-output drills (section 10.2): in test files only.
    const assertions = isTest ? findLiteralAssertions(extractor, plugin, file, source) : [];
    result.set(file, {
      hash,
      lang,
      generated: false,
      regions: analysis.regions,
      calls,
      imports,
      locals,
      namespaces,
      assertions,
    });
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
