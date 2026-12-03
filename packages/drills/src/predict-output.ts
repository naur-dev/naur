// The predict-output drill (spec section 10.2). A test assertion calls the region with literal
// arguments and compares the result with a literal: show the call, ask for the result. The
// correct option is the assertion's literal. Decoys come from reality first — what the call
// returned under killed mutants, read from vitest, jest and pytest failure messages — then from
// type-aware near misses. Options are compared by value (literalKey), so exactly one is right;
// without 3 distinct decoys there is no drill.
import { randomUUID } from 'node:crypto';
import {
  type Drill,
  formatLiteral,
  type LangId,
  type LiteralAssertion,
  type LiteralValue,
  LiteralValueSchema,
  literalKey,
  parseLiteral,
} from '@naur/core';

export const PREDICT_QUESTION = 'What does this call return?';
const DECOYS = 3;

export interface PredictOutputDrill extends Drill {
  type: 'predict-output';
  prompt: {
    question: string;
    /** The call, as the test writes it. */
    call: string;
    /** The function's code, so the user can work it out. */
    file: string;
    firstLine: number;
    lines: string[];
    options: string[];
  };
}

export interface PredictOutputAnswer {
  correct: number;
  /** Where each option came from. */
  sources: ('expected' | 'received' | 'near-miss')[];
}

/**
 * The value a failing assertion received, read from the runner's message, if the message is
 * about this assertion (its expected side equals `expected`). vitest and jest print
 * "expected -6 to be 6" or "Expected: 6 / Received: -6"; pytest prints "assert -6 == 6".
 */
export function receivedFromMessage(
  message: string,
  expected: LiteralValue,
  lang: LangId,
): LiteralValue | undefined {
  const want = literalKey(expected);
  const literal = (text: string, l: LangId) => parseLiteral(text.trim(), l);
  const vitest =
    /expected (.+?) to (?:be|equal|strictly equal|deeply equal|strict equal) (.+?)(?:\s*\/\/.*)?$/m.exec(
      message,
    );
  if (vitest) {
    const [received, exp] = [
      literal(vitest[1] as string, 'js'),
      literal(vitest[2] as string, 'js'),
    ];
    if (received !== undefined && exp !== undefined && literalKey(exp) === want) return received;
  }
  const jestExpected = /Expected:\s*(.+)$/m.exec(message)?.[1];
  const jestReceived = /Received:\s*(.+)$/m.exec(message)?.[1];
  if (jestExpected && jestReceived) {
    const [received, exp] = [literal(jestReceived, 'js'), literal(jestExpected, 'js')];
    if (received !== undefined && exp !== undefined && literalKey(exp) === want) return received;
  }
  const pytest = /assert (.+?) == (.+?)$/m.exec(message);
  if (pytest && lang === 'python') {
    const [received, exp] = [
      literal(pytest[1] as string, 'python'),
      literal(pytest[2] as string, 'python'),
    ];
    if (received !== undefined && exp !== undefined && literalKey(exp) === want) return received;
  }
  return undefined;
}

/**
 * Values close to `value` of the same type: what a small slip in the code would return.
 * Numbers keep the expected value's decimals (`decimals`), so 0.1 + 0.2 never shows as
 * 0.30000000000000004.
 */
export function nearMisses(value: LiteralValue, decimals = 1): LiteralValue[] {
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return [value + 1, value - 1, -value, value * 2, 0, value + 10];
    const d = Math.min(Math.max(decimals, 1), 10);
    const round = (n: number) => Number(n.toFixed(d));
    const step = 10 ** -d;
    return [value + 1, value - 1, -value, Math.round(value), value + step, 0].map(round);
  }
  if (typeof value === 'string') {
    const out: string[] = [
      value.toUpperCase(),
      value.toLowerCase(),
      value.slice(0, -1),
      `${value}s`,
      value.replaceAll('-', '_'),
      value.replaceAll('_', '-'),
      value.replaceAll(' ', ''),
      value.trim(),
      ` ${value}`,
      '',
    ];
    if (value.length > 1) out.push(`${value.slice(1)}${value[0]}`);
    return out;
  }
  if (Array.isArray(value)) {
    const last = value.at(-1);
    const out: LiteralValue[][] = [value.slice(0, -1), [...value].reverse(), []];
    if (last !== undefined) out.push([...value, last]);
    if (typeof value[0] === 'number') {
      out.push(value.map((v) => (typeof v === 'number' ? v + 1 : v)));
      out.push([...value, (value.at(-1) as number) + 1]);
    }
    return out;
  }
  // A boolean has one other value and null none: never 3 decoys.
  return typeof value === 'boolean' ? [!value] : [];
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export interface PredictOutputInput {
  assertion: LiteralAssertion;
  lang: LangId;
  regionId: string;
  /** The region's code, shown with the call. */
  file: string;
  firstLine: number;
  lines: string[];
  /** Values the call returned under killed mutants (from prepare). */
  received?: readonly LiteralValue[];
  random?: () => number;
}

/** The decimals a number literal is written with ("2.50" → 2, "6" → 0). */
function decimalsOf(text: string): number {
  // The group holds digits only, so its length is the number of decimals.
  return /\d\.(\d+)/.exec(text)?.[1]?.length ?? 0;
}

/**
 * The values cached for an assertion ("<test file>:<line>") across a region's killed mutants,
 * read back from their JSON. Anything that is not a literal value is skipped.
 */
export function receivedFor(
  mutants: readonly { received?: Readonly<Record<string, string>> | undefined }[],
  key: string,
): LiteralValue[] {
  const out: LiteralValue[] = [];
  for (const m of mutants) {
    const text = m.received?.[key];
    if (text === undefined) continue;
    try {
      const parsed = LiteralValueSchema.safeParse(JSON.parse(text));
      if (parsed.success) out.push(parsed.data);
    } catch {
      // not JSON: skipped
    }
  }
  return out;
}

/**
 * A predict-output drill, or undefined when there are not 3 distinct decoys, or when the
 * region's own code shows the call (a comment or example would give the answer away).
 */
export function generatePredictOutput(
  input: PredictOutputInput,
): { drill: PredictOutputDrill; answer: PredictOutputAnswer } | undefined {
  const random = input.random ?? Math.random;
  const { assertion, lang } = input;
  const compact = (s: string) => s.replace(/\s+/g, '');
  if (compact(input.lines.join('\n')).includes(compact(assertion.call))) return undefined;
  const seen = new Set([literalKey(assertion.expected)]);
  const decoys: { value: LiteralValue; source: 'received' | 'near-miss' }[] = [];
  const offer = (value: LiteralValue, source: 'received' | 'near-miss') => {
    const key = literalKey(value);
    if (seen.has(key) || decoys.length >= DECOYS) return;
    seen.add(key);
    decoys.push({ value, source });
  };
  for (const value of shuffle([...(input.received ?? [])], random)) offer(value, 'received');
  for (const value of nearMisses(assertion.expected, decimalsOf(assertion.expectedText))) {
    offer(value, 'near-miss');
  }
  if (decoys.length < DECOYS) return undefined;

  // Every option, the right one too, is written the same way, so none stands out by its form
  // (6_000 or 0x10 in the test would otherwise be the only option written like that).
  const options = shuffle(
    [
      {
        text: formatLiteral(assertion.expected, lang, assertion.expectedText),
        source: 'expected' as const,
      },
      ...decoys.map((d) => ({
        text: formatLiteral(d.value, lang, assertion.expectedText),
        source: d.source,
      })),
    ],
    random,
  );
  // Two values may still print alike (6 and 6.0 in one language): refuse rather than mislead.
  if (new Set(options.map((o) => o.text)).size !== options.length) return undefined;
  return {
    drill: {
      id: randomUUID(),
      type: 'predict-output',
      regionId: input.regionId,
      verified: true,
      prompt: {
        question: PREDICT_QUESTION,
        call: assertion.call,
        file: input.file,
        firstLine: input.firstLine,
        lines: input.lines,
        options: options.map((o) => o.text),
      },
    },
    answer: {
      correct: options.findIndex((o) => o.source === 'expected'),
      sources: options.map((o) => o.source),
    },
  };
}

/** Exact match on the chosen option (section 10.2). */
export function isCorrectOption(answer: PredictOutputAnswer, chosen: number): boolean {
  return chosen === answer.correct;
}
