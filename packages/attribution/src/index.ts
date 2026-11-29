// @naur/attribution: git layer, trailers, manual marks and line attribution (spec section 6).
export { type AttributeOptions, type AttributeResult, attributeFiles } from './attribute.ts';
export {
  ATTRIBUTION_CACHE_FILE,
  ATTRIBUTION_CACHE_SCHEMA_VERSION,
  type AttributionCache,
  type CacheEntry,
  type CacheStore,
  fileCacheStore,
  parseCache,
  stringifyCache,
} from './cache.ts';
export {
  type BlameLine,
  blameFile,
  isUncommitted,
  parseBlamePorcelain,
  UNCOMMITTED,
} from './git/blame.ts';
export { type CommitInfo, parseLog, readCommits } from './git/log.ts';
export {
  firstCommitSha,
  headBlobs,
  headCommit,
  listTree,
  lsFiles,
  parseLsTree,
  parseStatus,
  pathsTouchedBetween,
  remoteUrl,
  repoRoot,
  type TreeListing,
  type WorkingTreeStatus,
  workingBlobs,
  workingTreeStatus,
} from './git/repo.ts';
export {
  BlameIgnoreRevsError,
  createGitRunner,
  GIT_CONFIG_OVERRIDES,
  GitCommandError,
  GitNotFoundError,
  type GitResult,
  type GitRunner,
  type GitRunOptions,
  NotAGitRepositoryError,
  openRepository,
} from './git/run.ts';
export { applyMarks, defaultLabel, labelFromBlame, labelUncommitted } from './label.ts';
export {
  addMark,
  isRepoRelativePath,
  labelFromMark,
  MARKS_FILE,
  MARKS_SCHEMA_VERSION,
  type Mark,
  MarksError,
  markLookup,
  parseMarks,
  type RemoveMarkResult,
  readMarks,
  removeMark,
  stringifyMarks,
  writeMarks,
} from './marks.ts';
export {
  attributeRegion,
  attributeRegions,
  DEFAULT_THRESHOLDS,
  type Thresholds,
} from './regions.ts';
export {
  type AgentPatterns,
  type AgentPatternsFile,
  AgentPatternsSchema,
  agentForCommit,
  type CommitAgent,
  loadAgentPatterns,
} from './trailers.ts';

/** npm name of this package. */
export const packageName = '@naur/attribution';
