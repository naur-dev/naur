// The spot-the-bug drill (spec section 10.1, "Presentation and scoring"). The user sees the
// mutated region, with no diff, and picks the wrong line. The answer key stays in memory
// (section 10.6): this module never writes anything.
import { randomUUID } from 'node:crypto';
import type { Drill, LanguagePlugin, Region, RegionExtractor } from '@naur/core';
import { type RegionMutants, regionTextHash } from './cache.ts';
import { applyMutation, findMutations, type Mutation } from './mutate/engine.ts';

export const SPOT_BUG_QUESTION = 'One line in this function is wrong. Which one?';
export const FOLLOW_UP_QUESTION = 'Which test would catch it?';

export interface SpotBugDrill extends Drill {
  type: 'spot-bug';
  prompt: {
    question: string;
    file: string;
    /** File line of the first shown line. */
    firstLine: number;
    /** The region with the planted bug, exactly as the user sees it. */
    lines: string[];
    /** Shown for unverified drills: no test proved the change matters (section 10.1, step 5). */
    note?: string;
  };
}

export interface SpotBugAnswer {
  operator: Mutation['operator'];
  /** File lines that changed; an answer inside this span is correct. */
  changed: [number, number];
  originalLines: string[];
  mutatedLines: string[];
  /** Tests that caught the bug (verified drills). */
  caughtBy: string[];
  /** The optional follow-up: one failing test and three decoys that passed. */
  followUp?: { question: string; choices: string[]; correct: number };
}

/** The operator difficulty for a card: new cards get easier bugs (section 10.1, step 3). */
export function targetDifficulty(stability: number | undefined): Mutation['difficulty'] {
  if (stability === undefined || stability < 3) return 'easy';
  return stability < 21 ? 'medium' : 'hard';
}

const ORDER: Mutation['difficulty'][] = ['easy', 'medium', 'hard'];

/** Picks mutants closest to the wanted difficulty first, then a stable random pick. */
function choose<T extends { difficulty: Mutation['difficulty'] }>(
  items: readonly T[],
  wanted: Mutation['difficulty'],
  random: () => number,
): T | undefined {
  if (items.length === 0) return undefined;
  const distance = (d: Mutation['difficulty']) =>
    Math.abs(ORDER.indexOf(d) - ORDER.indexOf(wanted));
  const best = Math.min(...items.map((i) => distance(i.difficulty)));
  const pool = items.filter((i) => distance(i.difficulty) === best);
  return pool[Math.floor(random() * pool.length)] ?? pool[0];
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** The suite a test belongs to: the part before the last " > " (file, class or package). */
function suiteOf(test: string): string {
  const at = test.lastIndexOf(' > ');
  return at === -1 ? '' : test.slice(0, at);
}

/** One real failing test and three tests from the same files that passed, shuffled. */
export function followUp(
  caughtBy: readonly string[],
  passing: readonly string[],
  random: () => number,
): SpotBugAnswer['followUp'] {
  const real = caughtBy[0];
  if (!real) return undefined;
  const others = passing.filter((t) => !caughtBy.includes(t));
  const sameSuite = others.filter((t) => suiteOf(t) === suiteOf(real));
  const decoys = shuffle(sameSuite.length >= 3 ? sameSuite : others, random).slice(0, 3);
  if (decoys.length < 3) return undefined;
  const choices = shuffle([real, ...decoys], random);
  return { question: FOLLOW_UP_QUESTION, choices, correct: choices.indexOf(real) };
}

export interface SpotBugInput {
  extractor: RegionExtractor;
  plugin: LanguagePlugin;
  file: string;
  source: string;
  region: Region;
  /** Verified mutants of the region (from prepare), if any. */
  verified: RegionMutants | undefined;
  /** True if no test reaches the region (test gap 1). */
  untested: boolean;
  allowUnverified: boolean;
  /** The card's stability in days, or undefined for a new card. */
  stability: number | undefined;
  /** Deterministic in tests; Math.random otherwise. */
  random?: () => number;
}

/**
 * A spot-the-bug drill for a region, or undefined when there is none: a killed mutant
 * (verified), or for an untested region, any mutant when unverified drills are allowed.
 */
export function generateSpotBug(
  input: SpotBugInput,
): { drill: SpotBugDrill; answer: SpotBugAnswer } | undefined {
  const random = input.random ?? Math.random;
  const mutations = findMutations(input);
  const byId = new Map(mutations.map((m) => [m.id, m]));
  const wanted = targetDifficulty(input.stability);

  let mutation: Mutation | undefined;
  let caughtBy: string[] = [];
  const verified =
    input.verified?.textHash === regionTextHash(input.source, input.region)
      ? input.verified
      : undefined;
  if (verified) {
    const killed = verified.mutants
      .filter((m) => m.status === 'killed' && byId.has(m.id))
      .map((m) => ({ ...m, difficulty: (byId.get(m.id) as Mutation).difficulty }));
    const picked = choose(killed, wanted, random);
    if (picked) {
      mutation = byId.get(picked.id);
      caughtBy = picked.failingTests;
    }
  }
  if (!mutation && input.untested && input.allowUnverified) {
    mutation = choose(mutations, wanted, random);
  }
  if (!mutation) return undefined;

  const mutant = applyMutation(input.source, mutation);
  const shift = mutant.split('\n').length - input.source.split('\n').length;
  const lines = mutant.split('\n').slice(input.region.startLine - 1, input.region.endLine + shift);
  const originalLines = input.source.split('\n').slice(mutation.startLine - 1, mutation.endLine);
  const mutatedLines = mutant.split('\n').slice(mutation.startLine - 1, mutation.endLine + shift);
  const isVerified = caughtBy.length > 0;
  const prompt: SpotBugDrill['prompt'] = {
    question: SPOT_BUG_QUESTION,
    file: input.file,
    firstLine: input.region.startLine,
    lines,
  };
  if (!isVerified)
    prompt.note = 'No test covers this function, so this bug is not verified by a test.';
  // A removed line leaves a gap: the lines on either side of it count as the answer.
  const lastLine = input.region.endLine + shift;
  const changed: [number, number] =
    mutatedLines.length === 0
      ? [
          Math.max(input.region.startLine, mutation.startLine - 1),
          Math.min(lastLine, mutation.startLine),
        ]
      : [mutation.startLine, Math.max(mutation.startLine, mutation.endLine + shift)];
  const answer: SpotBugAnswer = {
    operator: mutation.operator,
    changed,
    originalLines,
    mutatedLines,
    caughtBy,
  };
  const question = isVerified
    ? followUp(caughtBy, verified?.passingTests ?? [], random)
    : undefined;
  if (question) answer.followUp = question;
  return {
    drill: {
      // Random: an ID derived from the mutation could be traced back to the answer.
      id: randomUUID(),
      type: 'spot-bug',
      regionId: input.region.id,
      verified: isVerified,
      prompt,
    },
    answer,
  };
}

/** Correct if the chosen file line is inside the mutant's changed span. */
export function isCorrectLine(answer: SpotBugAnswer, line: number): boolean {
  return line >= answer.changed[0] && line <= answer.changed[1];
}
