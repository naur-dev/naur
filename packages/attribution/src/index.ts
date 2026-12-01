// @naur/attribution: git layer, trailers, manual marks and line attribution (spec section 6).
export {
  type AttributeOptions,
  type AttributeResult,
  attributeFiles,
  eventLookup,
  forEachLimit,
} from './attribute.ts';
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
export type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
export { adaptersFor } from './logs/adapters.ts';
export { type ClaudeCodeAdapterOptions, claudeCodeAdapter } from './logs/claude-code.ts';
export {
  type CodexAdapterOptions,
  codexAdapter,
  type DiffHunk,
  parseUnifiedDiff,
} from './logs/codex.ts';
export { type CopilotCliAdapterOptions, copilotCliAdapter } from './logs/copilot-cli.ts';
export { type CursorAdapterOptions, cursorAdapter } from './logs/cursor.ts';
export { cursorLineHash, cursorMurmur3, cursorNormaliseLine } from './logs/cursor-hash.ts';
export { addedLineIndexes, splitText } from './logs/diff.ts';
export {
  type CollectOptions,
  collectSessionEvents,
  SESSION_EVENTS_CACHE_FILE,
  SESSION_EVENTS_CACHE_SCHEMA_VERSION,
  type SessionEventIndex,
  sessionEventsCacheStore,
} from './logs/events.ts';
export { eventFingerprints, lineFingerprints, normaliseLine } from './logs/fingerprint.ts';
export { type JsonlRecord, readJsonl } from './logs/jsonl.ts';
export { type LineOrigin, type MatchOptions, matchLines, type SessionEvent } from './logs/match.ts';
export { type OpenCodeAdapterOptions, opencodeAdapter } from './logs/opencode.ts';
export {
  claudeProjectFolder,
  isRelatedPath,
  normaliseLogPath,
  relativeToRoot,
} from './logs/paths.ts';
export {
  applyWal,
  newSqliteDatabase,
  openSqlite,
  queryRows,
  SqliteReadError,
  tableNames,
} from './logs/sqlite.ts';
