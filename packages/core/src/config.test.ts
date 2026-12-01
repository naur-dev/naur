import { describe, expect, it } from 'vitest';
import { AGENT_IDS, AgentIdSchema, isAgentId } from './agents.ts';
import { ConfigError, DEFAULT_CONFIG, parseConfig, stringifyConfig } from './config.ts';

describe('agent IDs', () => {
  it('lists every agent from spec section 5.3', () => {
    expect(AGENT_IDS).toContain('claude-code');
    expect(AGENT_IDS).toContain('unknown-agent');
    expect(isAgentId('codex')).toBe(true);
    expect(isAgentId('gpt')).toBe(false);
    expect(AgentIdSchema.safeParse('jules').success).toBe(true);
  });
});

describe('config.toml (spec section 12.2)', () => {
  it('gives the spec defaults for an empty file', () => {
    const config = parseConfig('schema_version = 1\n');
    expect(config).toEqual(DEFAULT_CONFIG);
    expect(config.attribution.agent_threshold).toBe(0.7);
    expect(config.attribution.human_threshold).toBe(0.1);
    expect(config.attribution.match_tolerance_minutes).toBe(10);
    expect(config.scan.min_region_loc).toBe(3);
    expect(config.ai.enabled).toBe(false);
    expect(config.ai.send_code).toBe(false);
  });

  it('parses the full example from the spec', () => {
    const config = parseConfig(`
schema_version = 1

[scan]
languages = ["ts", "python"]
ignore = ["dist/**"]
min_region_loc = 5

[attribution]
sources = ["manual", "trailers"]
agents = ["claude-code"]
match_tolerance_minutes = 5
agent_threshold = 0.8
human_threshold = 0.2

[risk]
churn_weight = 1.0
fan_in_weight = 0.5
test_gap_weight = 0.5

[tests]
command = "pnpm vitest run"
timeout_seconds = 30
related_only = false

[drills]
session_minutes = 10
new_per_day = 3
mix = { spot_bug = 0.5, call_path = 0.25, predict_output = 0.25 }
allow_unverified = false

[scheduler]
desired_retention = 0.85
author_prior_stability_days = 20

[ai]
enabled = true
provider = "ollama"
model = "llama"
send_code = false
base_url = "http://localhost:11434"

[badge]
metric = "self"
`);
    expect(config.scan.languages).toEqual(['ts', 'python']);
    expect(config.attribution.sources).toEqual(['manual', 'trailers']);
    expect(config.attribution.agent_threshold).toBe(0.8);
    expect(config.drills.mix.call_path).toBe(0.25);
    expect(config.ai.provider).toBe('ollama');
    expect(config.badge.metric).toBe('self');
  });

  it('rejects unknown keys, wrong types and bad thresholds with a named error', () => {
    expect(() => parseConfig('schema_version = 1\n[scan]\nlanguage = ["ts"]\n')).toThrow(
      ConfigError,
    );
    expect(() => parseConfig('schema_version = 1\n[scan]\nmin_region_loc = "3"\n')).toThrow(
      /scan\.min_region_loc/,
    );
    expect(() =>
      parseConfig(
        'schema_version = 1\n[attribution]\nagent_threshold = 0.1\nhuman_threshold = 0.5\n',
      ),
    ).toThrow(/human_threshold/);
    expect(() => parseConfig('schema_version = 1\n[scan]\nlanguages = ["cobol"]\n')).toThrow(
      ConfigError,
    );
  });

  it('rejects invalid TOML and missing or newer schema versions', () => {
    expect(() => parseConfig('[scan')).toThrow(ConfigError);
    expect(() => parseConfig('[scan]\n')).toThrow(/schema_version/);
    expect(() => parseConfig('schema_version = 99\n')).toThrow(/newer version of naur/);
  });
});

describe('stringifyConfig', () => {
  it('writes TOML that parses back to the same settings', () => {
    const config = parseConfig('schema_version = 1\n[scan]\nlanguages = ["ts", "python"]\n');
    const text = stringifyConfig(config);
    expect(text.startsWith('# naur settings')).toBe(true);
    expect(parseConfig(text)).toEqual(config);
    expect(parseConfig(stringifyConfig(DEFAULT_CONFIG))).toEqual(DEFAULT_CONFIG);
  });
});
