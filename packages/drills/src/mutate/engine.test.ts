// Phase 7 acceptance: every operator has tests per applicable language showing it produces
// exactly one change. For each language, one snippet exercises every operator the language
// supports; every mutant must differ from the original in exactly one contiguous span, inside
// the region, and still parse. Exclusion snippets prove logging calls, string contents,
// comments and assertions are never mutated.
import type { LangId, LanguagePlugin, RegionExtractor } from '@naur/core';
import { createCSharpExtractor, csharpPlugin } from '@naur/lang-csharp';
import { createGoExtractor, goPlugin } from '@naur/lang-go';
import { createJavaExtractor, javaPlugin } from '@naur/lang-java';
import { createJavaScriptExtractor, javascriptPlugin } from '@naur/lang-js';
import { createPythonExtractor, pythonPlugin } from '@naur/lang-python';
import { createRustExtractor, rustPlugin } from '@naur/lang-rust';
import { createTypeScriptExtractor, typescriptPlugin } from '@naur/lang-ts';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMutation, findMutations, lineSpan, type Mutation } from './engine.ts';

interface Case {
  lang: LangId;
  file: string;
  plugin: () => LanguagePlugin;
  create: () => Promise<RegionExtractor>;
  /** Uses every operator the language supports. */
  all: string;
  /** Only logging, string, comment and assertion targets: no mutants allowed. */
  excluded: string;
  /** Expected changes, `original → replacement`, one or more per operator. */
  expect: Partial<Record<Mutation['operator'], string[]>>;
}

const CASES: Case[] = [
  {
    lang: 'ts',
    file: 'src/a.ts',
    plugin: typescriptPlugin,
    create: createTypeScriptExtractor,
    all: `export function f(a: number, xs: number[]): number {
  if (a < 1 && !done) { save(a, 2); }
  for (let i = 0; i < xs.length; i++) { a = a + xs[i] * 2; }
  pair(3, 4);
  return a === 0 ? 1 : a;
}`,
    excluded: `export function g(x: number): void {
  console.log(x < 1, 'a < b');
  // if (x < 1) return 0;
  expect(x + 1).toBe(2);
  const s = \`\${'a' + 'b'}\`;
}`,
    expect: {
      boundary: ['< → <=', '< → <='],
      'equality-flip': ['=== → !=='],
      'connector-swap': ['&& → ||'],
      'negation-removal': ['!done → done'],
      'arithmetic-swap': ['+ → -', '* → /'],
      'off-by-one': ['i → i + 1', 'xs.length → xs.length + 1'],
      'literal-change': ['1 → 0', '0 → 1', '0 → 1', '1 → 0'],
      'return-value': ['a === 0 ? 1 : a → 0'],
      'call-removal': ['save(a, 2); → ', 'pair(3, 4); → '],
      'argument-swap': ['3, 4 → 4, 3'],
      'condition-forcing': ['a < 1 && !done → true', 'a < 1 && !done → false'],
    },
  },
  {
    lang: 'js',
    file: 'src/a.js',
    plugin: javascriptPlugin,
    create: createJavaScriptExtractor,
    all: `function f(a, xs) {
  if (a > 1 || !done) { save(a, 2); }
  for (let i = 0; i <= xs.length; i++) { a = a - xs[i] / 2; }
  pair(3, 4);
  return a == 0 ? true : false;
}`,
    excluded: `function g(x) {
  console.error(x > 1);
  /* x - 1 */
  assert.equal(x + 1, 2);
}`,
    expect: {
      boundary: ['> → >=', '<= → <'],
      'equality-flip': ['== → !='],
      'connector-swap': ['|| → &&'],
      'negation-removal': ['!done → done'],
      'arithmetic-swap': ['- → +', '/ → *'],
      'off-by-one': ['i → i + 1', 'xs.length → xs.length + 1'],
      'literal-change': ['1 → 0', '0 → 1', '0 → 1', 'true → false', 'false → true'],
      'return-value': ['a == 0 ? true : false → null'],
      'call-removal': ['save(a, 2); → ', 'pair(3, 4); → '],
      'argument-swap': ['3, 4 → 4, 3'],
      'condition-forcing': ['a > 1 || !done → true', 'a > 1 || !done → false'],
    },
  },
  {
    lang: 'python',
    file: 'src/a.py',
    plugin: pythonPlugin,
    create: createPythonExtractor,
    all: `def f(a, xs):
    if a is not None and not done and a <= 1:
        save(a, 2)
    for i in range(len(xs)):
        a = a + xs[0] * 2
    pair(3, 4)
    return a == 0 or True
`,
    excluded: `def g(x):
    print(x <= 1)
    logger.info("x is %s", x + 1)
    # x - 1
    assert x + 1 == 2
`,
    expect: {
      boundary: ['<= → <'],
      'equality-flip': ['is not → is', '== → !='],
      'connector-swap': ['and → or', 'and → or', 'or → and'],
      'negation-removal': ['not done → done'],
      'arithmetic-swap': ['+ → -', '* → /'],
      'off-by-one': ['len(xs) → len(xs) + 1', '0 → 0 + 1'],
      'literal-change': ['1 → 0', '0 → 1', '0 → 1', 'True → False'],
      'return-value': ['a == 0 or True → None'],
      // The only statement of the if block becomes pass; a statement among others goes with its line.
      'call-removal': ['save(a, 2) → pass', 'pair(3, 4) → '],
      'argument-swap': ['3, 4 → 4, 3'],
      'condition-forcing': [
        'a is not None and not done and a <= 1 → True',
        'a is not None and not done and a <= 1 → False',
      ],
    },
  },
  {
    lang: 'rust',
    file: 'src/a.rs',
    plugin: rustPlugin,
    create: createRustExtractor,
    all: `fn f(a: i32, xs: &[i32]) -> Result<i32, E> {
    if a >= 1 && !done { save(a, 2); }
    for i in 0..xs.len() { let _ = xs[i] - 1; }
    let v = g(a)?;
    pair(3, 4);
    return Ok(a + v * 2 == 0);
}`,
    excluded: `fn h(x: i32) {
    println!("{}", x - 1);
    log::info!("{}", x + 1);
    // x + 1
    assert_eq!(x + 1, 2);
}`,
    expect: {
      boundary: ['>= → >'],
      'equality-flip': ['== → !='],
      'connector-swap': ['&& → ||'],
      'negation-removal': ['!done → done'],
      'arithmetic-swap': ['- → +', '+ → -', '* → /'],
      'off-by-one': ['xs.len() → xs.len() + 1', 'i → i + 1'],
      'literal-change': ['1 → 0', '0 → 1', '1 → 0', '0 → 1'],
      'return-value': ['Ok(a + v * 2 == 0) → Default::default()'],
      'call-removal': ['save(a, 2); → ', 'pair(3, 4); → '],
      'argument-swap': ['3, 4 → 4, 3'],
      'check-flip': ['g(a)? → g(a)'],
      'condition-forcing': ['a >= 1 && !done → true', 'a >= 1 && !done → false'],
    },
  },
  {
    lang: 'go',
    file: 'a.go',
    plugin: goPlugin,
    create: createGoExtractor,
    all: `package p

func f(a int, xs []int, err error) int {
	if err != nil && !done {
		save(a, 2)
	}
	for i := 0; i < len(xs); i++ {
		a = a + xs[i]*2
	}
	pair(3, 4)
	same := a == 2
	_ = same
	return a / 1
}`,
    excluded: `package p

func g(x int) {
	fmt.Println(x < 1)
	log.Printf("%d", x+1)
	// x + 1
}`,
    expect: {
      boundary: ['< → <='],
      'connector-swap': ['&& → ||'],
      'negation-removal': ['!done → done'],
      'arithmetic-swap': ['+ → -', '* → /', '/ → *'],
      'off-by-one': ['len(xs) → len(xs) + 1', 'i → i + 1'],
      'literal-change': ['0 → 1', '1 → 0'],
      'return-value': ['a / 1 → 0'],
      'call-removal': ['save(a, 2) → ', 'pair(3, 4) → '],
      'argument-swap': ['3, 4 → 4, 3'],
      'check-flip': ['!= → =='],
      'equality-flip': ['== → !='],
      'condition-forcing': ['err != nil && !done → true', 'err != nil && !done → false'],
    },
  },
  {
    lang: 'java',
    file: 'src/main/java/A.java',
    plugin: javaPlugin,
    create: createJavaExtractor,
    all: `class A {
  int f(int a, int[] xs) {
    if (a <= 1 && !done) { save(a, 2); }
    for (int i = 0; i < xs.length; i++) { a = a + xs[i] * 2; }
    pair(3, 4);
    return a == 0 ? 1 : a;
  }
}`,
    excluded: `class B {
  void g(int x) {
    System.out.println(x < 1);
    logger.info("x " + x);
    // x + 1
    assertEquals(x + 1, 2);
  }
}`,
    expect: {
      boundary: ['<= → <', '< → <='],
      'equality-flip': ['== → !='],
      'connector-swap': ['&& → ||'],
      'negation-removal': ['!done → done'],
      'arithmetic-swap': ['+ → -', '* → /'],
      'off-by-one': ['xs.length → xs.length + 1', 'i → i + 1'],
      'literal-change': ['1 → 0', '0 → 1', '0 → 1', '1 → 0'],
      'return-value': ['a == 0 ? 1 : a → 0'],
      'call-removal': ['save(a, 2); → ', 'pair(3, 4); → '],
      'argument-swap': ['3, 4 → 4, 3'],
      'condition-forcing': ['a <= 1 && !done → true', 'a <= 1 && !done → false'],
    },
  },
  {
    lang: 'csharp',
    file: 'src/A.cs',
    plugin: csharpPlugin,
    create: createCSharpExtractor,
    all: `class A {
  int F(int a, int[] xs) {
    if (a > 1 || !done) { Save(a, 2); }
    for (int i = 0; i < xs.Length; i++) { a = a - xs[i] / 2; }
    Pair(3, 4);
    return a != 0 ? 1 : a;
  }
}`,
    excluded: `class B {
  void G(int x) {
    Console.WriteLine(x < 1);
    Debug.Assert(x + 1 == 2);
    // x + 1
    Assert.Equal(x + 1, 2);
  }
}`,
    expect: {
      boundary: ['> → >=', '< → <='],
      'equality-flip': ['!= → =='],
      'connector-swap': ['|| → &&'],
      'negation-removal': ['!done → done'],
      'arithmetic-swap': ['- → +', '/ → *'],
      'off-by-one': ['i → i + 1', 'xs.Length → xs.Length + 1'],
      'literal-change': ['1 → 0', '0 → 1', '0 → 1', '1 → 0'],
      'return-value': ['a != 0 ? 1 : a → default'],
      'call-removal': ['Save(a, 2); → ', 'Pair(3, 4); → '],
      'argument-swap': ['3, 4 → 4, 3'],
      'condition-forcing': ['a > 1 || !done → true', 'a > 1 || !done → false'],
    },
  },
];

interface Token {
  text: string;
  start: number;
  end: number;
}

/** Words, numbers and operator characters, with their offsets. */
function tokens(source: string): Token[] {
  return [...source.matchAll(/[A-Za-z_]\w*|\d+|\S/g)].map((m) => ({
    text: m[0],
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/** The run where two token lists differ: [from, end in the first, end in the second]. */
function changedRun(a: Token[], b: Token[]): [number, number, number] {
  let from = 0;
  while (from < a.length && from < b.length && a[from]?.text === b[from]?.text) from++;
  let endA = a.length;
  let endB = b.length;
  while (endA > from && endB > from && a[endA - 1]?.text === b[endB - 1]?.text) {
    endA--;
    endB--;
  }
  return [from, endA, endB];
}

describe.each(CASES)('mutation operators: $lang', (c) => {
  let extractor: RegionExtractor;
  beforeAll(async () => {
    extractor = await c.create();
  });
  const regionOf = (source: string) => {
    const regions = extractor.extract(c.file, source, { minRegionLoc: 1 });
    const region = regions[0];
    if (!region) throw new Error(`no region in ${c.lang} snippet`);
    return region;
  };

  it('produces every operator the language supports, with the expected changes', () => {
    const region = regionOf(c.all);
    const mutations = findMutations({
      extractor,
      plugin: c.plugin(),
      file: c.file,
      source: c.all,
      region,
    });
    const operators = new Set(mutations.map((m) => m.operator));
    expect([...operators].sort()).toEqual(
      c
        .plugin()
        .mutators.map((m) => m.id)
        .sort(),
    );
    for (const [operator, changes] of Object.entries(c.expect)) {
      const found = mutations
        .filter((m) => m.operator === operator)
        .map((m) => `${m.original.replace(/\s+/g, ' ').trim()} → ${m.replacement}`);
      expect(found.sort(), operator).toEqual([...changes].sort());
    }
  });

  it('makes exactly one change per mutant, inside the region, and the mutant parses', () => {
    const region = regionOf(c.all);
    const [regionStart, regionEnd] = lineSpan(c.all, region.startLine, region.endLine);
    const mutations = findMutations({
      extractor,
      plugin: c.plugin(),
      file: c.file,
      source: c.all,
      region,
    });
    expect(mutations.length).toBeGreaterThan(10);
    for (const m of mutations) {
      const mutant = applyMutation(c.all, m);
      // Token by token, original and mutant differ in one contiguous run, and every original
      // token in that run lies inside the mutation's span: exactly one change.
      const [before, after] = [tokens(c.all), tokens(mutant)];
      const [from, toBefore, toAfter] = changedRun(before, after);
      expect(toBefore - from + (toAfter - from), m.id).toBeGreaterThan(0);
      for (const t of before.slice(from, toBefore)) {
        expect(t.start, m.id).toBeGreaterThanOrEqual(m.start);
        expect(t.end, m.id).toBeLessThanOrEqual(m.end);
      }
      expect(c.all.slice(0, m.start) + m.replacement + c.all.slice(m.end)).toBe(mutant);
      expect(m.start).toBeGreaterThanOrEqual(regionStart);
      expect(m.end).toBeLessThanOrEqual(regionEnd);
      expect(extractor.hasSyntaxError(c.file, mutant), m.id).toBe(false);
      // IDs carry no source text (section 10.6).
      expect(m.id).toMatch(/^[a-z-]+:\d+:\d+:\d+$/);
    }
    expect(new Set(mutations.map((m) => m.id)).size).toBe(mutations.length);
  });

  it('never mutates logging calls, string contents, comments or assertions', () => {
    const region = regionOf(c.excluded);
    const mutations = findMutations({
      extractor,
      plugin: c.plugin(),
      file: c.file,
      source: c.excluded,
      region,
    });
    expect(mutations.map((m) => `${m.operator} ${m.original}`)).toEqual([]);
  });
});
