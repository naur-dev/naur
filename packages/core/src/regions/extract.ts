import type { Node, QueryMatch, Tree } from 'web-tree-sitter';
import { Parser, Query } from 'web-tree-sitter';
import { toPosixPath } from '../glob.ts';
import { sha1 } from '../hash.ts';
import type { LangId, LanguagePlugin, Region, RegionSyntax } from '../types.ts';
import { type GrammarSource, loadGrammar } from './grammar.ts';
import { countNonBlank, normaliseBody, splitLines } from './text.ts';

/** Regions smaller than this many non-blank lines are ignored (spec section 7.1). */
export const DEFAULT_MIN_REGION_LOC = 3;

export interface ExtractOptions {
  /** Default 3 (config `min_region_loc`). */
  minRegionLoc?: number;
}

/**
 * The stable region ID: sha1(file + qualifiedName + ordinal), joined with NUL separators.
 * The ordinal is a number for languages without overloads, and "signature:n" for those with.
 */
export function regionId(file: string, qualifiedName: string, ordinal: number | string): string {
  return sha1(`${toPosixPath(file)}\0${qualifiedName}\0${ordinal}`);
}

/** Qualified name: the scope names of all enclosing nodes, outermost first, then the name. */
function qualifiedNameOf(
  node: Node,
  name: string,
  prefix: readonly string[],
  syntax: RegionSyntax,
): string {
  const parts = [...prefix, name];
  for (let p = node.parent; p; p = p.parent) {
    const scope = syntax.scopeName(p);
    if (scope) parts.unshift(scope);
  }
  return parts.join('.');
}

/**
 * Extracts regions from a parsed tree. Pure: no I/O. Output order is by position in the
 * file, so the same input always gives the same output.
 */
export function extractRegionsFromTree(input: {
  file: string;
  lang: LangId;
  source: string;
  tree: Tree;
  query: Query;
  syntax: RegionSyntax;
  minRegionLoc?: number;
}): Region[] {
  const file = toPosixPath(input.file);
  const minLoc = input.minRegionLoc ?? DEFAULT_MIN_REGION_LOC;
  const lines = splitLines(input.source);

  const seen = new Set<number>();
  const found: {
    start: number;
    end: number;
    signature: string | undefined;
    region: Omit<Region, 'id'>;
  }[] = [];
  for (const capture of input.query.captures(input.tree.rootNode)) {
    if (capture.name !== 'region' || seen.has(capture.node.id)) continue;
    seen.add(capture.node.id);
    const candidate = input.syntax.classify(capture.node);
    if (!candidate) continue;

    const startLine = candidate.spanStart.startPosition.row + 1;
    const endLine = candidate.spanEnd.endPosition.row + 1;
    const body = lines.slice(startLine - 1, endLine);
    // Leading decorators belong to the span and hash, but not to the size.
    const locStartLine = (candidate.locStart ?? candidate.spanStart).startPosition.row + 1;
    const loc = countNonBlank(lines.slice(locStartLine - 1, endLine));
    if (loc < minLoc) continue;

    found.push({
      start: candidate.spanStart.startIndex,
      end: candidate.spanEnd.endIndex,
      signature: candidate.signature,
      region: {
        file,
        lang: input.lang,
        kind: candidate.kind,
        name: candidate.name,
        qualifiedName: qualifiedNameOf(
          capture.node,
          candidate.name,
          candidate.prefix ?? [],
          input.syntax,
        ),
        startLine,
        endLine,
        contentHash: sha1(normaliseBody(body)),
        loc,
      },
    });
  }

  found.sort((a, b) => a.start - b.start || b.end - a.end);
  // Ordinals count regions with the same qualified name (and signature, if any) in order.
  const ordinals = new Map<string, number>();
  return found.map(({ region, signature }) => {
    const key =
      signature === undefined ? region.qualifiedName : `${region.qualifiedName}\0${signature}`;
    const n = ordinals.get(key) ?? 0;
    ordinals.set(key, n + 1);
    const ordinal = signature === undefined ? n : `${signature}:${n}`;
    return { id: regionId(file, region.qualifiedName, ordinal), ...region };
  });
}

/** Thrown when a file needs a grammar that the extractor was not created with. */
export class GrammarNotLoadedError extends Error {
  override readonly name = 'GrammarNotLoadedError';
  readonly grammar: string;

  constructor(grammar: string, file: string, loaded: readonly string[]) {
    super(
      `${file} needs the grammar ${grammar}, but this extractor loaded only ` +
        `${loaded.join(', ') || 'none'}. Create the extractor with every grammar its plugin uses.`,
    );
    this.grammar = grammar;
  }
}

/** Thrown when tree-sitter gives up on a file (for example a parse timeout). */
export class ParseFailedError extends Error {
  override readonly name = 'ParseFailedError';
  readonly file: string;

  constructor(file: string) {
    super(
      `Could not parse ${file}. Check that it is a valid source file, or exclude it in .naur/config.toml.`,
    );
    this.file = file;
  }
}

/** Parses files of one language and extracts their regions. Create once, reuse for many files. */
export class RegionExtractor {
  private readonly parsers = new Map<string, { parser: Parser; query: Query }>();

  private readonly plugin: LanguagePlugin;

  private constructor(plugin: LanguagePlugin) {
    this.plugin = plugin;
  }

  /** Loads (and checksum-verifies) every grammar the plugin uses. */
  static async create(
    plugin: LanguagePlugin,
    grammars: readonly GrammarSource[],
  ): Promise<RegionExtractor> {
    const extractor = new RegionExtractor(plugin);
    for (const grammar of grammars) {
      const language = await loadGrammar(grammar);
      const parser = new Parser();
      parser.setLanguage(language);
      extractor.parsers.set(grammar.file, {
        parser,
        query: new Query(language, plugin.regionQuery),
      });
    }
    return extractor;
  }

  /** Compiled extra queries (for example `callQuery`), per grammar and query text. */
  private readonly queries = new Map<string, Query>();

  private loadedFor(file: string): { parser: Parser; query: Query; grammar: string } {
    const grammar = this.plugin.grammarFor(file);
    const loaded = this.parsers.get(grammar);
    if (!loaded) throw new GrammarNotLoadedError(grammar, file, [...this.parsers.keys()]);
    return { ...loaded, grammar };
  }

  private queryFor(grammar: string, parser: Parser, file: string, querySource: string): Query {
    const key = `${grammar}\0${querySource}`;
    let query = this.queries.get(key);
    if (!query) {
      const language = parser.language;
      if (!language) throw new GrammarNotLoadedError(grammar, file, []);
      query = new Query(language, querySource);
      this.queries.set(key, query);
    }
    return query;
  }

  /** Regions of one file. `file` is repo-relative; its extension picks the grammar. */
  extract(file: string, source: string, options: ExtractOptions = {}): Region[] {
    return this.analyse(file, source, undefined, options).regions;
  }

  /**
   * Runs another query of the plugin (for example `callQuery`) on a file and returns its
   * captures in document order. Used by the call graph (spec section 10.3).
   */
  captures(file: string, source: string, querySource: string): QueryCaptureInfo[] {
    return this.analyse(file, source, querySource, {}, false).captures;
  }

  /** True if the file has a syntax error (an ERROR or MISSING node anywhere in its tree). */
  hasSyntaxError(file: string, source: string): boolean {
    const tree = this.loadedFor(file).parser.parse(source);
    if (!tree) throw new ParseFailedError(file);
    try {
      return tree.rootNode.hasError;
    } finally {
      tree.delete();
    }
  }

  /**
   * Runs another query of the plugin on a file and hands its matches, with live syntax nodes,
   * to `use`. The tree is freed when `use` returns, so nodes must not escape it.
   */
  matches<T>(
    file: string,
    source: string,
    querySource: string,
    use: (matches: QueryMatch[], tree: Tree) => T,
  ): T {
    const loaded = this.loadedFor(file);
    const query = this.queryFor(loaded.grammar, loaded.parser, file, querySource);
    const tree = loaded.parser.parse(source);
    if (!tree) throw new ParseFailedError(file);
    try {
      return use(query.matches(tree.rootNode), tree);
    } finally {
      tree.delete();
    }
  }

  /**
   * Regions and the captures of another query, from one parse of the file. Compiled queries
   * are kept, so analysing many files compiles each query once.
   */
  analyse(
    file: string,
    source: string,
    querySource: string | undefined,
    options: ExtractOptions = {},
    withRegions = true,
  ): { regions: Region[]; captures: QueryCaptureInfo[] } {
    const result = this.analyseAll(
      file,
      source,
      querySource === undefined ? [] : [querySource],
      options,
      withRegions,
    );
    return { regions: result.regions, captures: result.captures[0] ?? [] };
  }

  /**
   * Regions and the captures of several other queries (calls, imports), from one parse.
   * `captures[i]` belongs to `queries[i]`.
   */
  analyseAll(
    file: string,
    source: string,
    queries: readonly string[],
    options: ExtractOptions = {},
    withRegions = true,
  ): { regions: Region[]; captures: QueryCaptureInfo[][] } {
    const loaded = this.loadedFor(file);
    const extras = queries.map((q) => this.queryFor(loaded.grammar, loaded.parser, file, q));
    const tree = loaded.parser.parse(source);
    if (!tree) throw new ParseFailedError(file);
    try {
      const regions = withRegions
        ? extractRegionsFromTree({
            file,
            lang: this.plugin.id,
            source,
            tree,
            query: loaded.query,
            syntax: this.plugin.syntax,
            ...(options.minRegionLoc === undefined ? {} : { minRegionLoc: options.minRegionLoc }),
          })
        : [];
      const captures = extras.map((extra) =>
        extra.captures(tree.rootNode).map((c) => ({
          name: c.name,
          text: c.node.text,
          line: c.node.startPosition.row + 1,
        })),
      );
      return { regions, captures };
    } finally {
      tree.delete();
    }
  }
}

/** One capture of a query, without tree-sitter objects (they are freed after the query). */
export interface QueryCaptureInfo {
  name: string;
  text: string;
  /** 1-based line where the captured node starts. */
  line: number;
}
