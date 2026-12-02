// The call-path drill (spec section 10.3):
//   "Which of these functions can call X directly?" (choose all that apply): X's real callers and
//   non-callers from the same folder.
//   "What does X call first when Y is true?" for a simple branch: an if whose block starts with
//   one resolved call.
// Only generated when at least 90% of X's own calls were resolved (to a region, or certainly to
// a library). A decoy is never a function that might call X through an unresolved call.
// Scoring: the exact set is correct; some real callers and no wrong one is partial (Hard,
// section 10.5); any wrong option, or none chosen, is wrong.
import { randomUUID } from 'node:crypto';
import {
  type CallGraph,
  callNameOf,
  type Drill,
  type GraphRegion,
  type LangId,
  type LanguagePlugin,
  type RegionExtractor,
} from '@naur/core';

export const RESOLUTION_THRESHOLD = 0.9;

export interface CallPathRegion extends GraphRegion {
  file: string;
}

export interface CallPathDrill extends Drill {
  type: 'call-path';
  prompt: {
    question: string;
    /** "choose-all" for callers, "choose-one" for the branch question. */
    mode: 'choose-all' | 'choose-one';
    options: string[];
  };
}

export interface CallPathAnswer {
  /** Indexes of the correct options. */
  correct: number[];
}

/** Share of a region's calls that were decided (resolved to a region, or certainly external). */
export function resolutionShare(graph: Pick<CallGraph, 'coverage'>, regionId: string): number {
  const c = graph.coverage.get(regionId);
  return !c || c.total === 0 ? 1 : c.decided / c.total;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const directoryOf = (file: string) =>
  file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.';

/**
 * Option labels: qualified names, with the file when two options share a name, and the line
 * too when they also share the file (overloads), so no two options read the same.
 */
export function labels(regions: readonly CallPathRegion[]): string[] {
  const counter = (keys: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
    return (k: string) => counts.get(k) ?? 0;
  };
  const byName = counter(regions.map((r) => r.qualifiedName));
  const withFile = regions.map((r) =>
    byName(r.qualifiedName) > 1 ? `${r.qualifiedName} (${r.file})` : r.qualifiedName,
  );
  const byFile = counter(withFile);
  return regions.map((r, i) => {
    const label = withFile[i] as string;
    return byFile(label) > 1 ? `${r.qualifiedName} (${r.file}:${r.startLine})` : label;
  });
}

/**
 * Regions that make any call by the target's name other than a resolved call to a different
 * region: an ambiguous call, or one judged external, may still reach the target. Never a decoy.
 */
export function maybeCallers(graph: CallGraph, target: CallPathRegion): Set<string> {
  const name = callNameOf(target);
  return new Set(
    graph.calls
      .filter(
        (c) =>
          c.name === name &&
          c.caller !== undefined &&
          !(c.status === 'internal' && c.callee !== target.id),
      )
      .map((c) => c.caller as string),
  );
}

export interface CallPathInput {
  target: CallPathRegion;
  /** Every region outside test files. */
  regions: readonly CallPathRegion[];
  graph: CallGraph;
  random?: () => number;
}

/** "Which of these functions can call X directly?", or undefined when there is no fair one. */
export function generateCallersDrill(
  input: CallPathInput,
): { drill: CallPathDrill; answer: CallPathAnswer } | undefined {
  const { target, regions, graph } = input;
  const random = input.random ?? Math.random;
  if (resolutionShare(graph, target.id) < RESOLUTION_THRESHOLD) return undefined;
  const byId = new Map(regions.map((r) => [r.id, r]));
  const callers = [...(graph.callers.get(target.id) ?? [])]
    .map((id) => byId.get(id))
    .filter((r): r is CallPathRegion => r !== undefined);
  if (callers.length === 0) return undefined;
  const unsure = maybeCallers(graph, target);
  const dir = directoryOf(target.file);
  const nonCallers = regions.filter(
    (r) =>
      r.id !== target.id &&
      directoryOf(r.file) === dir &&
      !callers.some((c) => c.id === r.id) &&
      !unsure.has(r.id),
  );
  if (nonCallers.length < 2) return undefined;
  const real = shuffle(callers, random).slice(0, 3);
  const fake = shuffle(nonCallers, random).slice(0, Math.max(2, Math.min(4, 6 - real.length)));
  const options = shuffle([...real, ...fake], random);
  const names = labels(options);
  return {
    drill: {
      id: randomUUID(),
      type: 'call-path',
      regionId: target.id,
      verified: true,
      prompt: {
        question: `Which of these functions can call ${target.qualifiedName} directly?`,
        mode: 'choose-all',
        options: names,
      },
    },
    answer: { correct: options.flatMap((o, i) => (real.includes(o) ? [i] : [])) },
  };
}

/** If statements and their blocks, per language. */
export const BRANCH_QUERIES: Record<LangId, string> = {
  ts: '(if_statement condition: (parenthesized_expression (_) @condition) consequence: (_) @consequence)',
  js: '(if_statement condition: (parenthesized_expression (_) @condition) consequence: (_) @consequence)',
  python: '(if_statement condition: (_) @condition consequence: (block) @consequence)',
  go: '(if_statement condition: (_) @condition consequence: (block) @consequence)',
  rust: '(if_expression condition: (_) @condition consequence: (block) @consequence)',
  java: '(if_statement condition: (parenthesized_expression (_) @condition) consequence: (_) @consequence)',
  csharp: '(if_statement condition: (_) @condition consequence: (_) @consequence)',
};

export interface BranchInput extends CallPathInput {
  extractor: RegionExtractor;
  plugin: LanguagePlugin;
  source: string;
}

/** "What does X call first when Y is true?", for a simple branch; undefined if there is none. */
export function generateBranchDrill(
  input: BranchInput,
): { drill: CallPathDrill; answer: CallPathAnswer } | undefined {
  const { target, regions, graph, extractor, plugin, source } = input;
  const random = input.random ?? Math.random;
  if (resolutionShare(graph, target.id) < RESOLUTION_THRESHOLD) return undefined;
  const byId = new Map(regions.map((r) => [r.id, r]));
  const ownCalls = graph.calls.filter((c) => c.caller === target.id);
  const branches = extractor.matches(target.file, source, BRANCH_QUERIES[plugin.id], (matches) =>
    matches.flatMap((m) => {
      const condition = m.captures.find((c) => c.name === 'condition')?.node;
      const body = m.captures.find((c) => c.name === 'consequence')?.node;
      if (!condition || !body) return [];
      return [
        {
          condition: condition.text.replace(/\s+/g, ' '),
          conditionEnd: condition.endPosition.row + 1,
          start: body.startPosition.row + 1,
          end: body.endPosition.row + 1,
        },
      ];
    }),
  );
  for (const branch of branches) {
    if (branch.start < target.startLine || branch.end > target.endLine) continue;
    if (branch.condition.length > 60) continue;
    // Calls in the block after the condition's last line: a call on that line may be the
    // condition's own, so a branch written on one line is skipped.
    const inBody = ownCalls.filter((c) => c.line > branch.conditionEnd && c.line <= branch.end);
    if (inBody.length === 0) continue;
    const firstLine = Math.min(...inBody.map((c) => c.line));
    const first = inBody.filter((c) => c.line === firstLine);
    // One call on the first line, resolved: otherwise "first" is not clear.
    if (first.length !== 1 || first[0]?.status !== 'internal') continue;
    const answer = byId.get(first[0].callee as string);
    if (!answer || answer.id === target.id) continue;
    // A function called before the branch or in its condition is also called "first" in a
    // sense: never a decoy.
    const earlier = new Set(
      ownCalls.filter((c) => c.line <= branch.conditionEnd && c.callee).map((c) => c.callee),
    );
    const fair = (r: CallPathRegion) =>
      r.id !== answer.id && r.id !== target.id && !earlier.has(r.id);
    const others = new Map<string, CallPathRegion>();
    for (const c of ownCalls) {
      const r = c.callee ? byId.get(c.callee) : undefined;
      if (r && fair(r)) others.set(r.id, r);
    }
    for (const r of regions) {
      if (others.size >= 6) break;
      if (fair(r) && directoryOf(r.file) === directoryOf(target.file)) others.set(r.id, r);
    }
    if (others.size < 2) continue;
    const options = shuffle([answer, ...shuffle([...others.values()], random).slice(0, 3)], random);
    return {
      drill: {
        id: randomUUID(),
        type: 'call-path',
        regionId: target.id,
        verified: true,
        prompt: {
          question: `What does ${target.qualifiedName} call first when ${branch.condition} is true?`,
          mode: 'choose-one',
          options: labels(options),
        },
      },
      answer: { correct: [options.indexOf(answer)] },
    };
  }
  return undefined;
}

/** The exact set: correct. Some right options and no wrong one: partial. Otherwise wrong. */
export function scoreCallPath(
  answer: CallPathAnswer,
  chosen: readonly number[],
): 'correct' | 'partial' | 'wrong' {
  const want = new Set(answer.correct);
  const got = new Set(chosen);
  if (got.size === 0 || [...got].some((i) => !want.has(i))) return 'wrong';
  return got.size === want.size ? 'correct' : 'partial';
}
