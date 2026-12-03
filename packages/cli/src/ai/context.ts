// The AI layer as the CLI uses it (spec sections 13 and 17, Phase 10): pick the engine (an API,
// Ollama or an installed AI CLI), wrap it in the privacy gate and the audit log, and give the
// drill session what it may use the AI for: explain grading, hints, "why this matters".
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type AiEngine,
  type Ask,
  aiHint,
  buildRubric,
  type CodeContext,
  chooseEngine,
  type DetectedEngine,
  detectEngines,
  type Fetch,
  gradeExplanation,
  guarded,
  type Rubric,
  RubricSchema,
  whyItMatters,
} from '@naur/ai';
import type { LangId, NaurConfig } from '@naur/core';
import { z } from 'zod';
import type { PlannedDrill, SessionAi } from '../drill/engine.ts';
import { shownCode } from '../drill/engine.ts';
import type { CliIo } from '../io.ts';

export const LANGUAGE_NAMES: Record<LangId, string> = {
  ts: 'TypeScript',
  js: 'JavaScript',
  python: 'Python',
  rust: 'Rust',
  go: 'Go',
  java: 'Java',
  csharp: 'C#',
};

export interface AiContext {
  engine: AiEngine;
  ask: Ask;
}

/** The platform for detection: this process's, with the command's environment. */
export function platformEnv(env: Record<string, string | undefined>) {
  return {
    platform: process.platform,
    env,
    home: env.USERPROFILE || env.HOME || process.env.USERPROFILE || process.env.HOME || '.',
  };
}

/** What can be used here (naur doctor --ai). Ollama is asked only when `probe` is true. */
export function detect(
  config: NaurConfig,
  env: Record<string, string | undefined>,
  probe: boolean,
  fetchImpl?: Fetch,
): Promise<DetectedEngine[]> {
  return detectEngines(config.ai, platformEnv(env), {
    probeOllama: probe,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

/**
 * The AI context for a command, or undefined when the AI layer is off. Nothing is detected,
 * started or sent while [ai].enabled is false (section 13, rule 1).
 */
export async function aiContext(options: {
  config: NaurConfig;
  env: Record<string, string | undefined>;
  dataDir: string;
  io: CliIo;
  now: () => Date;
  /** Tests answer here instead of the network. */
  fetch?: Fetch;
}): Promise<AiContext | undefined> {
  const { config, env } = options;
  if (!config.ai.enabled) return undefined;
  const fetchOption = options.fetch ? { fetch: options.fetch } : {};
  const detected = await detect(config, env, true, options.fetch);
  const engine = await chooseEngine(config.ai, detected, { env, ...fetchOption });
  const { io } = options;
  const gate = guarded({
    config: config.ai,
    engine,
    dataDir: options.dataDir,
    now: options.now,
    warn: (message: string) => io.stderr(`naur: ${message}\n`),
    ...(io.interactive && io.prompt
      ? { confirm: async (q: string) => /^y(es)?$/i.test((await io.prompt?.(q))?.trim() ?? '') }
      : {}),
  });
  return { engine, ask: gate.ask };
}

const RubricFileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  rubric: RubricSchema,
});

/**
 * Rubrics are cached by the region's content hash: the same code gets the same rubric, and no
 * second request. They are AI output made for this user, so they live in the personal data
 * folder (rule 5), never in the repository where a commit could share them.
 */
export function rubricCache(dataDir: string) {
  const dir = join(dataDir, 'rubrics');
  const file = (regionId: string, contentHash: string) =>
    join(dir, `${regionId}-${contentHash}.json`);
  return {
    async get(regionId: string, contentHash: string): Promise<Rubric | undefined> {
      try {
        const parsed = RubricFileSchema.safeParse(
          JSON.parse(await readFile(file(regionId, contentHash), 'utf8')),
        );
        return parsed.success ? parsed.data.rubric : undefined;
      } catch {
        return undefined;
      }
    },
    async set(regionId: string, contentHash: string, rubric: Rubric): Promise<void> {
      await mkdir(dir, { recursive: true });
      const target = file(regionId, contentHash);
      await writeFile(
        `${target}.${process.pid}.tmp`,
        `${JSON.stringify({ schemaVersion: 1, rubric })}\n`,
        'utf8',
      );
      await rename(`${target}.${process.pid}.tmp`, target);
    },
  };
}

/** The code context of a drill for a prompt: what the user sees. */
function contextOf(planned: PlannedDrill, lines: readonly string[]): CodeContext {
  return {
    language: LANGUAGE_NAMES[planned.region.lang],
    where: `${planned.region.file} › ${planned.region.qualifiedName}`,
    code: lines.join('\n'),
  };
}

/** What a drill session may use the AI layer for (section 17's allowed uses). */
export function sessionAi(ai: AiContext, cache: ReturnType<typeof rubricCache>): SessionAi {
  return {
    label: ai.engine.label,
    async grade(planned, text, signal) {
      // The rubric comes from the real code (planned.code), never from a planted bug.
      const ctx = contextOf(planned, planned.code.lines);
      let rubric = await cache.get(planned.region.id, planned.region.contentHash);
      if (!rubric) {
        rubric = await buildRubric(ai.ask, ctx, signal);
        await cache.set(planned.region.id, planned.region.contentHash, rubric);
      }
      return gradeExplanation(ai.ask, ctx, rubric, text, signal);
    },
    hint(planned, structural, signal) {
      // A tool that keeps its prompts on disk never gets a planted bug (CLAUDE.md rule 2):
      // the structural hint is used instead.
      if (ai.engine.keepsPrompts && planned.drill.type === 'spot-bug') {
        return Promise.reject(new Error(`${ai.engine.label} keeps prompts: no AI hint here.`));
      }
      return aiHint(
        ai.ask,
        {
          ...contextOf(planned, shownCode(planned).lines),
          question: planned.drill.drill.prompt.question,
          structural,
        },
        signal,
      );
    },
    why(planned, signal) {
      const d = planned.drill;
      if (d.type !== 'spot-bug' || ai.engine.keepsPrompts) return Promise.resolve('');
      return whyItMatters(
        ai.ask,
        {
          ...contextOf(planned, planned.code.lines),
          was: d.answer.originalLines.join('\n'),
          now: d.answer.mutatedLines.join('\n'),
        },
        signal,
      );
    },
  };
}
