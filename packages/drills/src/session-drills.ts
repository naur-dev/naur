// A session's drills for one region (spec sections 10 and 11): every drill type the region
// can have right now, how an answer scores (into the outcome the FSRS rating uses, section
// 10.5), and the structural hint for each (section 15.2). Answer keys stay in memory (10.6).
import { randomUUID } from 'node:crypto';
import {
  type CallGraph,
  type Drill,
  type DrillType,
  type LanguagePlugin,
  type LiteralAssertion,
  MUTATION_OPERATORS,
  type Region,
  type RegionExtractor,
} from '@naur/core';
import type { RegionMutants } from './cache.ts';
import {
  type CallPathAnswer,
  type CallPathDrill,
  type CallPathRegion,
  generateBranchDrill,
  generateCallersDrill,
  scoreCallPath,
} from './call-path.ts';
import {
  generatePredictOutput,
  isCorrectOption,
  type PredictOutputAnswer,
  type PredictOutputDrill,
  receivedFor,
} from './predict-output.ts';
import {
  generateSpotBug,
  isCorrectLine,
  type SpotBugAnswer,
  type SpotBugDrill,
} from './spot-bug.ts';

export const EXPLAIN_QUESTION =
  'In 2–5 sentences, explain what this function does and why: its inputs, what it returns, and an edge case.';

/** The "explain it" drill (section 10.4): graded by the AI layer when the answer comes in. */
export interface ExplainDrill extends Drill {
  type: 'explain';
  prompt: { question: string; file: string; firstLine: number; lines: string[] };
}

export type ObjectiveDrill =
  | { type: 'spot-bug'; drill: SpotBugDrill; answer: SpotBugAnswer }
  | { type: 'call-path'; drill: CallPathDrill; answer: CallPathAnswer }
  | { type: 'predict-output'; drill: PredictOutputDrill; answer: PredictOutputAnswer };

/** A drill of a session. Explain drills have no answer key: the AI grades them. */
export type SessionDrill = ObjectiveDrill | { type: 'explain'; drill: ExplainDrill; answer: null };

export interface RegionDrillContext {
  extractor: RegionExtractor;
  plugin: LanguagePlugin;
  file: string;
  source: string;
  region: Region;
  /** The region's prepared mutants, if `naur prepare` ran for it. */
  mutants: RegionMutants | undefined;
  /** True if no test reaches the region. */
  untested: boolean;
  allowUnverified: boolean;
  /** The card's stability, or undefined for a new card. */
  stability: number | undefined;
  graph: CallGraph;
  /** Every region outside test files, for call-path options. */
  regions: readonly CallPathRegion[];
  /** Literal assertions that call this region, keyed "<test file>:<line>". */
  assertions: readonly (LiteralAssertion & { key: string })[];
  /** True when an explain drill may be asked (AI on, opted in, and the 7-day rule met). */
  explain?: boolean;
  random?: () => number;
}

/** Every drill type the region can have now, built (with answers) and ready to ask. */
export function drillsForRegion(ctx: RegionDrillContext): Partial<Record<DrillType, SessionDrill>> {
  const random = ctx.random ?? Math.random;
  const out: Partial<Record<DrillType, SessionDrill>> = {};

  const spot = generateSpotBug({
    extractor: ctx.extractor,
    plugin: ctx.plugin,
    file: ctx.file,
    source: ctx.source,
    region: ctx.region,
    verified: ctx.mutants,
    untested: ctx.untested,
    allowUnverified: ctx.allowUnverified,
    stability: ctx.stability,
    random,
  });
  if (spot) out['spot-bug'] = { type: 'spot-bug', ...spot };

  const target = ctx.regions.find((r) => r.id === ctx.region.id) ?? {
    ...ctx.region,
    file: ctx.file,
  };
  const input = { target, regions: ctx.regions, graph: ctx.graph, random };
  // Half the time ask about callers first, else the branch; fall back to the other.
  const [first, second] =
    random() < 0.5
      ? [
          () => generateCallersDrill(input),
          () =>
            generateBranchDrill({
              ...input,
              extractor: ctx.extractor,
              plugin: ctx.plugin,
              source: ctx.source,
            }),
        ]
      : [
          () =>
            generateBranchDrill({
              ...input,
              extractor: ctx.extractor,
              plugin: ctx.plugin,
              source: ctx.source,
            }),
          () => generateCallersDrill(input),
        ];
  const path = first() ?? second();
  if (path) out['call-path'] = { type: 'call-path', ...path };

  const lines = ctx.source.split(/\r?\n/).slice(ctx.region.startLine - 1, ctx.region.endLine);
  for (const assertion of ctx.assertions) {
    const predict = generatePredictOutput({
      assertion,
      lang: ctx.plugin.id,
      regionId: ctx.region.id,
      file: ctx.file,
      firstLine: ctx.region.startLine,
      lines,
      received: receivedFor(ctx.mutants?.mutants ?? [], assertion.key),
      random,
    });
    if (predict) {
      out['predict-output'] = { type: 'predict-output', ...predict };
      break;
    }
  }
  if (ctx.explain) {
    out.explain = {
      type: 'explain',
      drill: {
        id: randomUUID(),
        type: 'explain',
        regionId: ctx.region.id,
        verified: false,
        prompt: {
          question: EXPLAIN_QUESTION,
          file: ctx.file,
          firstLine: ctx.region.startLine,
          lines,
        },
      },
      answer: null,
    };
  }
  return out;
}

/** What the user answered: a file line (spot the bug) or option indexes. */
export type UserAnswer = { line: number } | { choices: readonly number[] };

/** The outcome of an answer, for the FSRS rating (section 10.5). */
export function outcomeOf(d: ObjectiveDrill, answer: UserAnswer): 'correct' | 'partial' | 'wrong' {
  switch (d.type) {
    case 'spot-bug':
      return 'line' in answer && isCorrectLine(d.answer, answer.line) ? 'correct' : 'wrong';
    case 'predict-output': {
      const chosen = 'choices' in answer ? answer.choices : [];
      return chosen.length === 1 && isCorrectOption(d.answer, chosen[0] as number)
        ? 'correct'
        : 'wrong';
    }
    case 'call-path':
      return scoreCallPath(d.answer, 'choices' in answer ? answer.choices : []);
  }
}

const SPOT_HINTS: Record<
  (typeof MUTATION_OPERATORS)[keyof typeof MUTATION_OPERATORS]['class'],
  string
> = {
  relational: 'Look closely at the comparisons.',
  logical: 'Look at how the conditions combine.',
  arithmetic: 'Check the arithmetic.',
  constant: 'Check the literal values.',
  return: 'Look at what each path returns.',
  call: 'Check the calls and their arguments.',
  'error-handling': 'Look at how errors are checked.',
  'control-flow': 'Look at the conditions of the branches.',
};

/**
 * A structural hint (section 15.2): where to look, never the line or the value. Using it
 * lowers the rating to Hard.
 */
export function hintFor(d: SessionDrill): string {
  switch (d.type) {
    case 'explain':
      return 'Say what goes in, what comes out, and one case where it behaves differently.';
    case 'spot-bug':
      return SPOT_HINTS[MUTATION_OPERATORS[d.answer.operator].class];
    case 'predict-output':
      return 'Trace the call through the function line by line with these arguments.';
    case 'call-path':
      return d.drill.prompt.mode === 'choose-all'
        ? 'A caller has to import or reach this function by name.'
        : 'Follow the branch body from its first line.';
  }
}
