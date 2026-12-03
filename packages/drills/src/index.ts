// @naur/drills: mutation engine, worktree runner and drill generators (spec section 10).
export {
  isFresh,
  MUTANTS_CACHE_DIR,
  MUTANTS_CACHE_VERSION,
  type MutantRecord,
  type RegionMutants,
  readRegionMutants,
  regionTextHash,
  writeRegionMutants,
} from './cache.ts';
export {
  applyMutation,
  type FindMutationsInput,
  findMutations,
  goZero,
  isAssertionCall,
  isExcluded,
  isLoggingCall,
  lineSpan,
  type Mutation,
  plusOne,
  rustZero,
  zeroValue,
} from './mutate/engine.ts';
export {
  isTestNamed,
  type PrepareAssertion,
  type PrepareOptions,
  type PrepareRegion,
  prepareDrills,
  type RegionOutcome,
  type RegionStatus,
  receivedValues,
  tryOrder,
} from './prepare.ts';
export {
  cmdLine,
  findProgram,
  nodePackageBin,
  type ProcessResult,
  runProcess,
  UnsafeArgumentError,
} from './runner/process.ts';
export {
  parseCargoText,
  parseGoTestJson,
  parseJestJson,
  parseJUnit,
  parseTrx,
  parseXml,
  type TestResult,
} from './runner/results.ts';
export {
  classify,
  RunCancelledError,
  type RunOutcome,
  type SessionOptions,
  TestRunnerNotFoundError,
  TestSession,
  testEnv,
  type Verdict,
  worktreeFolder,
} from './runner/verify.ts';
export {
  cleanupStaleWorktrees,
  createWorktree,
  DEPENDENCY_DIRS,
  NoCommitsError,
  removeWorktree,
  staleWorktrees,
  WORKTREE_PREFIX,
  type Worktree,
} from './runner/worktree.ts';
export {
  FOLLOW_UP_QUESTION,
  followUp,
  generateSpotBug,
  isCorrectLine,
  SPOT_BUG_QUESTION,
  type SpotBugAnswer,
  type SpotBugDrill,
  type SpotBugInput,
  targetDifficulty,
} from './spot-bug.ts';

/** npm name of this package. */
export const packageName = '@naur/drills';
export {
  BRANCH_QUERIES,
  type CallPathAnswer,
  type CallPathDrill,
  type CallPathRegion,
  generateBranchDrill,
  generateCallersDrill,
  RESOLUTION_THRESHOLD,
  resolutionShare,
  scoreCallPath,
} from './call-path.ts';
export {
  generatePredictOutput,
  isCorrectOption,
  nearMisses,
  PREDICT_QUESTION,
  type PredictOutputAnswer,
  type PredictOutputDrill,
  receivedFor,
  receivedFromMessage,
} from './predict-output.ts';
export {
  drillsForRegion,
  EXPLAIN_QUESTION,
  type ExplainDrill,
  hintFor,
  type ObjectiveDrill,
  outcomeOf,
  type RegionDrillContext,
  type SessionDrill,
  type UserAnswer,
} from './session-drills.ts';
