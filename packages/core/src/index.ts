export type { Node, QueryMatch, Tree } from 'web-tree-sitter';
export { AGENT_IDS, AgentIdSchema, isAgentId } from './agents.ts';
export {
  AI_API_ENGINES,
  AI_CLI_ENGINES,
  type AiEngineId,
  AiEngineIdSchema,
  type AttributionSource,
  AttributionSourceSchema,
  CONFIG_SCHEMA_VERSION,
  ConfigError,
  ConfigSchema,
  DEFAULT_CONFIG,
  type NaurConfig,
  parseConfig,
  stringifyConfig,
} from './config.ts';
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
export {
  dataDir,
  normaliseRemoteUrl,
  type PlatformInfo,
  repoDataDir,
  repoId,
} from './repo-id.ts';
export type * from './types.ts';

/** npm name of this package. */
export const packageName = '@naur/core';
export {
  ASSERTION_LOGIC,
  findLiteralAssertions,
  type LiteralAssertion,
  splitCall,
} from './assertions.ts';
export {
  buildCallGraph,
  type CallGraph,
  type CallSite,
  type CallStatus,
  callNameOf,
  callsInMacroArgs,
  type GraphFile,
  type GraphRegion,
  type LocalBinding,
  type ResolvedCall,
  splitCallee,
} from './callgraph.ts';
export {
  baselineOf,
  breakdown,
  type CoverageRegion,
  type CoverageSummary,
  coverageOf,
  coverageSummary,
  directoryOf,
  type Hotspot,
  hotspots,
} from './coverage.ts';
export {
  createModuleResolver,
  IMPORT_LOGIC,
  type ImportBinding,
  type ModuleResolver,
  parseImport,
} from './imports.ts';
export {
  formatLiteral,
  LITERAL_LOGIC,
  type LiteralValue,
  LiteralValueSchema,
  literalKey,
  parseLiteral,
  splitTopLevel,
} from './literal.ts';
export {
  COMMON_OPERATORS,
  MUTATION_OPERATORS,
  type MutationOperatorId,
  mutatorsFor,
} from './mutation.ts';
export {
  DESIRED_RETENTION_AT_STABILITY,
  daysBetween,
  daysUntil,
  FORGETTING_CURVE,
  retrievability,
} from './retrievability.ts';
export {
  churnNorms,
  DEFAULT_RISK_WEIGHTS,
  fanInNorms,
  percentile,
  type RiskWeights,
  riskWeight,
} from './risk.ts';
export {
  type AnswerOutcome,
  applyCodeChange,
  cardRetrievability,
  DEFAULT_DRILL_MS,
  type DrillType,
  type ExplainScore,
  explainRating,
  isDue,
  lineFingerprints,
  lineSimilarity,
  type Rating,
  RESET_SIMILARITY,
  ratingFor,
  reviewCard,
  type SchedulerOptions,
} from './scheduler.ts';
export {
  buildQueue,
  chooseDrillType,
  type DrillMix,
  EXPLAIN_WINDOW_DAYS,
  explainAllowed,
  medianMs,
  newCardsToday,
  type QueueItem,
  type QueueOptions,
  type QueueRegion,
} from './session.ts';
export {
  type Card,
  CardSchema,
  type CoverageSnapshot,
  CoverageSnapshotSchema,
  MIGRATIONS,
  type Migration,
  type ParsedStore,
  parseStore,
  type ReviewRecord,
  ReviewSchema,
  type SessionRecord,
  SessionSchema,
  STORES,
  type StoreName,
  StoreVersionError,
  serialiseRecord,
} from './store.ts';
export {
  roundTenth,
  TEAM_FILE_SCHEMA_VERSION,
  TEAM_MIN_MEMBERS,
  TEAM_UNDERSTOOD,
  type TeamFile,
  TeamFileSchema,
  type TeamNumbers,
  type TeamView,
  teamFileFor,
  teamView,
} from './team.ts';
