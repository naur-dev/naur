// .naur/config.toml (spec section 12.2). Keys keep their TOML (snake_case) names, so the
// file and the parsed object read the same. Unknown keys are errors, so typos are caught.
// Pure: reading the file is done at the edge (the CLI's loadConfig).
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { z } from 'zod';
import { AgentIdSchema } from './agents.ts';

export const CONFIG_SCHEMA_VERSION = 1;

const LangIdSchema = z.enum(['ts', 'js', 'python', 'rust', 'go', 'java', 'csharp']);
const Fraction = z.number().min(0).max(1);

export const AttributionSourceSchema = z.enum([
  'manual',
  'session-logs',
  'trailers',
  'bot-authors',
]);
export type AttributionSource = z.infer<typeof AttributionSourceSchema>;

const ScanSchema = z.strictObject({
  languages: z.array(LangIdSchema).default(['ts', 'js', 'python', 'rust', 'go', 'java', 'csharp']),
  ignore: z.array(z.string()).default(['dist/**', 'build/**', 'vendor/**', '**/*.min.js']),
  min_region_loc: z.int().min(1).default(3),
});

const AttributionSchema = z
  .strictObject({
    sources: z
      .array(AttributionSourceSchema)
      .default(['manual', 'session-logs', 'trailers', 'bot-authors']),
    /** Agents whose session logs are read (Phase 4 and 5). Trailers and bot authors always count. */
    agents: z
      .array(AgentIdSchema)
      .default(['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'copilot']),
    match_tolerance_minutes: z.number().min(0).default(10),
    agent_threshold: Fraction.default(0.7),
    human_threshold: Fraction.default(0.1),
  })
  .refine((a) => a.human_threshold < a.agent_threshold, {
    message: 'human_threshold must be lower than agent_threshold',
    path: ['human_threshold'],
  });

const RiskSchema = z.strictObject({
  churn_weight: z.number().min(0).default(1.0),
  fan_in_weight: z.number().min(0).default(0.5),
  test_gap_weight: z.number().min(0).default(0.5),
});

const TestsSchema = z.strictObject({
  command: z.string().min(1).default('auto'),
  timeout_seconds: z.number().positive().default(60),
  related_only: z.boolean().default(true),
});

const DrillsSchema = z.strictObject({
  session_minutes: z.number().positive().default(5),
  new_per_day: z.int().min(0).default(5),
  mix: z
    .strictObject({
      spot_bug: Fraction.default(0.6),
      call_path: Fraction.default(0.2),
      predict_output: Fraction.default(0.2),
    })
    .prefault({}),
  allow_unverified: z.boolean().default(true),
  /** Ask "explain it" drills in sessions (needs [ai] enabled; section 10.4). */
  explain: z.boolean().default(false),
});

const SchedulerSchema = z.strictObject({
  desired_retention: z.number().gt(0).lt(1).default(0.9),
  author_prior_stability_days: z.number().positive().default(30),
});

/**
 * AI engines (spec section 17, extended in Phase 10): HTTP APIs, a local Ollama, and the AI
 * command-line tools already installed on the machine, which use their own login.
 */
export const AI_API_ENGINES = ['anthropic', 'openai', 'openai-compatible', 'ollama'] as const;
export const AI_CLI_ENGINES = [
  'claude-code',
  'codex',
  'gemini-cli',
  'opencode',
  'copilot-cli',
] as const;
export const AiEngineIdSchema = z.enum([...AI_API_ENGINES, ...AI_CLI_ENGINES]);
export type AiEngineId = z.infer<typeof AiEngineIdSchema>;

const AiSchema = z.strictObject({
  enabled: z.boolean().default(false),
  /** "auto": the most private engine available (Ollama, then an installed CLI, then an API). */
  provider: z.union([z.literal('auto'), AiEngineIdSchema]).default('auto'),
  model: z.string().default(''),
  send_code: z.boolean().default(false),
  base_url: z.string().default(''),
  /** How long one AI request may take. */
  timeout_seconds: z.number().positive().max(600).default(120),
  /** Where an installed AI CLI is, when it is not found on PATH: { "claude-code" = "C:/…" }. */
  cli_paths: z.partialRecord(AiEngineIdSchema, z.string().min(1)).default({}),
});

const BadgeSchema = z.strictObject({
  // agent-share by default: the badge is meant to be committed, and your own understanding is
  // personal data (CLAUDE.md rule 5). self, team and team-or-self are there to choose.
  metric: z.enum(['self', 'team', 'agent-share', 'team-or-self']).default('agent-share'),
});

export const ConfigSchema = z.strictObject({
  schema_version: z.literal(CONFIG_SCHEMA_VERSION),
  scan: ScanSchema.prefault({}),
  attribution: AttributionSchema.prefault({}),
  risk: RiskSchema.prefault({}),
  tests: TestsSchema.prefault({}),
  drills: DrillsSchema.prefault({}),
  scheduler: SchedulerSchema.prefault({}),
  ai: AiSchema.prefault({}),
  badge: BadgeSchema.prefault({}),
});

export type NaurConfig = z.infer<typeof ConfigSchema>;

/** Thrown for a config file that cannot be read or does not match the schema (exit code 2). */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** The settings used when a repository has no config file. */
export const DEFAULT_CONFIG: NaurConfig = ConfigSchema.parse({
  schema_version: CONFIG_SCHEMA_VERSION,
});

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || '(top level)'}: ${issue.message}`)
    .join('; ');
}

/** Parses config.toml text. `where` names the file in error messages. */
export function parseConfig(text: string, where = 'config.toml'): NaurConfig {
  let raw: unknown;
  try {
    raw = parseToml(text);
  } catch (error) {
    throw new ConfigError(
      `${where} is not valid TOML: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const version = (raw as { schema_version?: unknown }).schema_version;
  if (typeof version === 'number' && version > CONFIG_SCHEMA_VERSION) {
    throw new ConfigError(
      `${where} has schema_version ${version}, written by a newer version of naur. Update naur.`,
    );
  }
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(`${where} is invalid: ${describeIssues(parsed.error)}`);
  }
  return parsed.data;
}

/** config.toml text for a configuration; parseConfig(stringifyConfig(c)) gives c back. */
export function stringifyConfig(config: NaurConfig): string {
  return `# naur settings for this repository (spec section 12.2). Commit this file.\n${stringifyToml(config)}\n`;
}
