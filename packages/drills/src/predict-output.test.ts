// Phase 8 acceptance: every predict-output drill has exactly one correct option and at least 3
// distinct decoys (spec sections 10.2 and 22). Checked on every kind of literal in every
// language, by reading each option back as a literal of that language: exactly one equals the
// expected value, and no two options are equal.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  findLiteralAssertions,
  formatLiteral,
  type LangId,
  type LiteralAssertion,
  type LiteralValue,
  literalKey,
  parseLiteral,
} from '@naur/core';
import { createTypeScriptExtractor, typescriptPlugin } from '@naur/lang-ts';
import { describe, expect, it } from 'vitest';
import {
  generatePredictOutput,
  isCorrectOption,
  nearMisses,
  PREDICT_QUESTION,
  receivedFor,
  receivedFromMessage,
} from './predict-output.ts';
import { parseJUnit } from './runner/results.ts';

const LANGS: LangId[] = ['ts', 'js', 'python', 'rust', 'go', 'java', 'csharp'];

/** A small seeded random, so failures repeat. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

function assertionOf(expected: LiteralValue, lang: LangId): LiteralAssertion {
  return {
    line: 3,
    test: 'adds',
    call: 'total(1, 2)',
    callee: { name: 'total' },
    args: [1, 2],
    expected,
    expectedText: formatLiteral(expected, lang),
  };
}

function check(expected: LiteralValue, lang: LangId, received: LiteralValue[], seed: number) {
  const result = generatePredictOutput({
    assertion: assertionOf(expected, lang),
    lang,
    regionId: 'r',
    file: 'src/a.ts',
    firstLine: 1,
    lines: ['function total() {}'],
    received,
    random: seeded(seed),
  });
  return result;
}

describe('predict-output drills', () => {
  it('always have exactly one correct option and at least 3 distinct decoys', () => {
    const random = seeded(7);
    const values: LiteralValue[] = [];
    for (let i = 0; i < 40; i++) {
      values.push(Math.round((random() - 0.5) * 200));
      values.push(Math.round((random() - 0.5) * 2000) / 10);
      values.push(['a-b', 'Hello World', 'x', '', 'snake_case', 'Ünïcode', 'a"b'][i % 7] as string);
      values.push([1, 2, 3].slice(0, i % 4));
      values.push(i % 2 === 0);
      values.push(null);
    }
    let drills = 0;
    let refused = 0;
    for (const lang of LANGS) {
      for (const [n, value] of values.entries()) {
        const received =
          n % 3 === 0 ? [value, typeof value === 'number' ? value - 3 : 'other'] : [];
        const result = check(value, lang, received, n);
        if (!result) {
          refused++;
          // Only values without 3 near misses are refused: booleans, null, the empty list and
          // the empty string.
          const noNearMisses =
            typeof value === 'boolean' ||
            value === null ||
            value === '' ||
            (Array.isArray(value) && value.length === 0);
          expect(noNearMisses, JSON.stringify(value)).toBe(true);
          continue;
        }
        drills++;
        const { options } = result.drill.prompt;
        const keys = options.map((o) => {
          const parsed = parseLiteral(o, lang);
          expect(parsed, `${lang}: ${o}`).not.toBeUndefined();
          return literalKey(parsed as LiteralValue);
        });
        expect(new Set(keys).size, `${lang}: ${options.join(' | ')}`).toBe(options.length);
        expect(keys.filter((k) => k === literalKey(value))).toHaveLength(1);
        expect(options.length - 1).toBeGreaterThanOrEqual(3);
        expect(keys[result.answer.correct]).toBe(literalKey(value));
        expect(isCorrectOption(result.answer, result.answer.correct)).toBe(true);
        expect(result.drill.prompt.question).toBe(PREDICT_QUESTION);
      }
    }
    expect(drills).toBeGreaterThan(1000);
    expect(refused).toBeGreaterThan(0);
  });

  it('uses values the call returned under killed mutants before near misses', () => {
    const result = check(6, 'ts', [-6, 7, 5], 1);
    const received = result?.answer.sources.filter((s) => s === 'received');
    expect(received).toHaveLength(3);
    expect([...(result?.drill.prompt.options ?? [])].sort()).toEqual(['-6', '5', '6', '7']);
  });

  it('never offers the correct value twice, even when a mutant returned it', () => {
    const result = check(6, 'python', [6, 6.0, -6], 2);
    expect(result?.drill.prompt.options.filter((o) => o === '6')).toHaveLength(1);
  });

  it('makes near misses of the same type', () => {
    expect(nearMisses(5)).toContain(4);
    expect(nearMisses('a-b')).toContain('a_b');
    expect(nearMisses([1, 2])).toContainEqual([1]);
    expect(nearMisses(true)).toEqual([false]);
    expect(nearMisses(null)).toEqual([]);
  });

  it('keeps the expected value’s decimals in near misses', () => {
    // 0.2 + 0.1 is 0.30000000000000004 in floating point: shown as 0.3.
    expect(nearMisses(0.2, 1)).toContain(0.3);
    expect(nearMisses(2.25, 2)).toEqual([3.25, 1.25, -2.25, 2, 2.26, 0]);
    for (const v of nearMisses(0.7, 1)) expect(String(v)).toMatch(/^-?\d+(\.\d)?$/);
  });

  it('writes arrays like the test does, and stays fast on any test text', () => {
    expect(formatLiteral([1, 2], 'csharp', 'new int[] { 0 }')).toBe('new int[] {1, 2}');
    expect(formatLiteral([1, 2], 'csharp', 'new[] { 0 }')).toBe('new[] {1, 2}');
    expect(formatLiteral([1, 2], 'go', '[]int{0}')).toBe('[]int{1, 2}');
    // Text shaped to make a careless regular expression take seconds (CodeQL).
    const started = performance.now();
    formatLiteral([1], 'csharp', `new${' '.repeat(50_000)}x`);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('writes the correct option like the decoys, not as the test spells it', () => {
    const result = generatePredictOutput({
      assertion: { ...assertionOf(6000, 'ts'), expectedText: '6_000' },
      lang: 'ts',
      regionId: 'r',
      file: 'src/a.ts',
      firstLine: 1,
      lines: ['function total() {}'],
      random: seeded(3),
    });
    const { options } = result?.drill.prompt ?? { options: [] };
    expect(options[result?.answer.correct ?? -1]).toBe('6000');
    expect(options.some((o) => o.includes('_'))).toBe(false);
  });

  it('refuses when the function’s own code shows the call', () => {
    const input = {
      assertion: assertionOf(3, 'ts'),
      lang: 'ts' as const,
      regionId: 'r',
      file: 'src/a.ts',
      firstLine: 1,
      random: seeded(1),
    };
    expect(
      generatePredictOutput({ ...input, lines: ['// total( 1,2 ) is 3', 'function total() {}'] }),
    ).toBeUndefined();
    expect(generatePredictOutput({ ...input, lines: ['function total() {}'] })).toBeDefined();
  });

  it('reads cached received values back, skipping what is not a literal', () => {
    const mutants = [
      { received: { 'a.test.ts:3': '-6', 'b.test.ts:1': '1' } },
      {},
      { received: { 'a.test.ts:3': '[1,"x"]' } },
      { received: { 'a.test.ts:3': '{"no":1}' } },
      { received: { 'a.test.ts:3': 'not json' } },
    ];
    expect(receivedFor(mutants, 'a.test.ts:3')).toEqual([-6, [1, 'x']]);
  });

  it('builds a drill end to end from a real assertion and cached received values', async () => {
    const extractor = await createTypeScriptExtractor();
    const source = [
      "import { clamp } from './clamp';",
      "it('clamps', () => {",
      '  expect(clamp(15, 0, 10)).toBe(10);',
      '});',
    ].join('\n');
    const [assertion] = findLiteralAssertions(
      extractor,
      typescriptPlugin(),
      'clamp.test.ts',
      source,
    );
    if (!assertion) throw new Error('no assertion');
    expect(assertion.call).toBe('clamp(15, 0, 10)');
    // What prepare cached: two killed mutants returned 15 and 0 for this assertion.
    const mutants = [
      { received: { 'clamp.test.ts:3': '15' } },
      { received: { 'clamp.test.ts:3': '0' } },
    ];
    const result = generatePredictOutput({
      assertion,
      lang: 'ts',
      regionId: 'r',
      file: 'src/clamp.ts',
      firstLine: 1,
      lines: ['export function clamp(x: number, lo: number, hi: number) {', '  return x;', '}'],
      received: receivedFor(mutants, `clamp.test.ts:${assertion.line}`),
      random: seeded(5),
    });
    if (!result) throw new Error('no drill');
    const { options } = result.drill.prompt;
    expect(result.drill.prompt.call).toBe('clamp(15, 0, 10)');
    expect(options[result.answer.correct]).toBe('10');
    expect(result.answer.sources.filter((s) => s === 'received')).toHaveLength(2);
    expect(options).toEqual(expect.arrayContaining(['10', '15', '0']));
    expect(options).toHaveLength(4);
  });
});

describe('received values from failure messages', () => {
  const results = resolve(import.meta.dirname, '../../../fixtures/test-results');
  const failure = (file: string) =>
    parseJUnit(readFileSync(join(results, file), 'utf8'), { errorIsFailure: false }).find(
      (r) => r.status === 'failed',
    )?.message ?? '';

  it('reads vitest and pytest messages captured from real runs', () => {
    // total([1, 2, 3]) should be 6; with + changed to - it returned -6.
    expect(receivedFromMessage(failure('vitest-fail.xml'), 6, 'ts')).toBe(-6);
    expect(receivedFromMessage(failure('pytest-fail.xml'), 6, 'python')).toBe(-6);
  });

  it('reads jest messages and ignores messages about another assertion', () => {
    expect(receivedFromMessage('Expected: "a-b"\nReceived: "a_b"', 'a-b', 'js')).toBe('a_b');
    expect(
      receivedFromMessage('expected 3 to be 4 // Object.is equality', 6, 'ts'),
    ).toBeUndefined();
    expect(receivedFromMessage('assert [1] == [1, 2]', [1, 2], 'python')).toEqual([1]);
  });
});
