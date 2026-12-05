// @naur/ai: the optional AI layer (spec section 17, Phase 10). Off by default.
export const packageName = '@naur/ai';
export {
  ANTHROPIC_DEFAULT_MODEL,
  anthropicEngine,
  extractJson,
  type Fetch,
  OLLAMA_DEFAULT_URL,
  ollamaEngine,
  ollamaModels,
  openAiEngine,
} from './api.ts';
export {
  answerFrom,
  CLI_BINARIES,
  type CliEngineId,
  cliEngine,
  invocation,
  KEEPS_PROMPTS,
  launchTarget,
  MAX_PROMPT_CHARS,
  plainText,
  runProgram,
} from './cli.ts';
export {
  AUTO_ORDER,
  chooseEngine,
  type DetectedEngine,
  detectEngines,
  extraDirs,
  findBinary,
  isVsCodeCopilotShim,
  keyVariable,
  type PlatformEnv,
} from './detect.ts';
export {
  AUDIT_FILE,
  type AuditRecord,
  AuditRecordSchema,
  CONSENT_FILE,
  consentQuestion,
  destinationOf,
  type GateOptions,
  guarded,
  hasConsent,
  readAudit,
  recordConsent,
} from './gate.ts';
export {
  type Ask,
  aiHint,
  buildRubric,
  type CodeContext,
  explainCode,
  type Grade,
  GradeSchema,
  gradeExplanation,
  type Rubric,
  RubricSchema,
  tidyAiJson,
  whyItMatters,
} from './tasks.ts';
export {
  AiDisabledError,
  type AiEngine,
  AiError,
  type AiPurpose,
  type AiRequest,
  type AiResponse,
  ENGINE_LABELS,
} from './types.ts';
