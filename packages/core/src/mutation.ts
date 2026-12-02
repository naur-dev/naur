// Mutation operators (spec section 10.1). Each language's queries/mutations.scm captures the
// syntax each operator can change; the engine in @naur/drills makes the mutants. Pure data.
import type { Mutator } from './types.ts';

export const MUTATION_OPERATORS = {
  /** < ↔ <=, > ↔ >= */
  boundary: { class: 'relational', difficulty: 'hard' },
  /** == ↔ !=, Python is ↔ is not */
  'equality-flip': { class: 'relational', difficulty: 'medium' },
  /** && ↔ ||, and ↔ or */
  'connector-swap': { class: 'logical', difficulty: 'medium' },
  /** !x → x, not x → x */
  'negation-removal': { class: 'logical', difficulty: 'easy' },
  /** + ↔ -, * ↔ / */
  'arithmetic-swap': { class: 'arithmetic', difficulty: 'medium' },
  /** n → n + 1 in index or loop bounds */
  'off-by-one': { class: 'arithmetic', difficulty: 'hard' },
  /** 0 ↔ 1, true ↔ false */
  'literal-change': { class: 'constant', difficulty: 'easy' },
  /** return x → the zero value */
  'return-value': { class: 'return', difficulty: 'easy' },
  /** Delete a non-logging call statement. */
  'call-removal': { class: 'call', difficulty: 'medium' },
  /** f(a, b) → f(b, a) for two literals of one kind, or two names */
  'argument-swap': { class: 'call', difficulty: 'hard' },
  /** Go err != nil → err == nil; Rust ? removed */
  'check-flip': { class: 'error-handling', difficulty: 'medium' },
  /** if (cond) → if (true) or if (false) */
  'condition-forcing': { class: 'control-flow', difficulty: 'easy' },
} as const satisfies Record<string, { class: string; difficulty: Mutator['difficulty'] }>;

export type MutationOperatorId = keyof typeof MUTATION_OPERATORS;

/** Operators that apply to every language. */
export const COMMON_OPERATORS: readonly MutationOperatorId[] = [
  'boundary',
  'equality-flip',
  'connector-swap',
  'negation-removal',
  'arithmetic-swap',
  'off-by-one',
  'literal-change',
  'return-value',
  'call-removal',
  'argument-swap',
  'condition-forcing',
];

/** The Mutator list for a language plugin. */
export function mutatorsFor(ids: readonly MutationOperatorId[]): Mutator[] {
  return ids.map((id) => ({ id, difficulty: MUTATION_OPERATORS[id].difficulty }));
}
