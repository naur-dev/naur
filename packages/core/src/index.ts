export type { Node, Tree } from 'web-tree-sitter';
export { globToRegExp, matchesAnyGlob, toPosixPath } from './glob.ts';
export { sha1, sha256 } from './hash.ts';
export {
  DEFAULT_MIN_REGION_LOC,
  type ExtractOptions,
  extractRegionsFromTree,
  GrammarNotLoadedError,
  ParseFailedError,
  type QueryCaptureInfo,
  RegionExtractor,
  regionId,
} from './regions/extract.ts';
export {
  GrammarChecksumError,
  type GrammarSource,
  initTreeSitter,
  loadGrammar,
} from './regions/grammar.ts';
export {
  type GrammarManifest,
  GrammarManifestSchema,
  grammarSourcesFromManifest,
} from './regions/manifest.ts';
export { countNonBlank, normaliseBody, splitLines } from './regions/text.ts';
export type * from './types.ts';

/** npm name of this package. */
export const packageName = '@naur/core';
