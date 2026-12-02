// Literal assertions per language (spec section 10.2) and the literal reader behind them.
import {
  findLiteralAssertions,
  formatLiteral,
  type LanguagePlugin,
  literalKey,
  parseLiteral,
  type RegionExtractor,
  splitCall,
} from '@naur/core';
import { createCSharpExtractor, csharpPlugin } from '@naur/lang-csharp';
import { createGoExtractor, goPlugin } from '@naur/lang-go';
import { createJavaExtractor, javaPlugin } from '@naur/lang-java';
import { createJavaScriptExtractor, javascriptPlugin } from '@naur/lang-js';
import { createPythonExtractor, pythonPlugin } from '@naur/lang-python';
import { createRustExtractor, rustPlugin } from '@naur/lang-rust';
import { createTypeScriptExtractor, typescriptPlugin } from '@naur/lang-ts';
import { describe, expect, it } from 'vitest';

describe('literals', () => {
  it('reads numbers, strings, booleans, null and lists in each language', () => {
    expect(parseLiteral('-5', 'ts')).toBe(-5);
    expect(parseLiteral('- 5', 'java')).toBe(-5);
    expect(parseLiteral('1_000', 'python')).toBe(1000);
    expect(parseLiteral('5i64', 'rust')).toBe(5);
    expect(parseLiteral('2.5f', 'java')).toBe(2.5);
    expect(parseLiteral('10m', 'csharp')).toBe(10);
    expect(parseLiteral('"a\\nb"', 'go')).toBe('a\nb');
    expect(parseLiteral("'it\\'s'", 'js')).toBe("it's");
    expect(parseLiteral('`raw\\n`', 'go')).toBe('raw\\n');
    expect(parseLiteral('r"\\d"', 'python')).toBe('\\d');
    expect(parseLiteral('@"a""b"', 'csharp')).toBe('a"b');
    expect(parseLiteral('True', 'python')).toBe(true);
    expect(parseLiteral('None', 'python')).toBeNull();
    expect(parseLiteral('nil', 'go')).toBeNull();
    expect(parseLiteral('[1, [2, "x"]]', 'python')).toEqual([1, [2, 'x']]);
    expect(parseLiteral('[]int{1, 2}', 'go')).toEqual([1, 2]);
    expect(parseLiteral('new int[] {1, 2}', 'java')).toEqual([1, 2]);
    expect(parseLiteral('vec![1, 2]', 'rust')).toEqual([1, 2]);
    expect(parseLiteral('&[]', 'rust')).toEqual([]);
  });

  it('refuses what is not a literal: names, calls, interpolation', () => {
    for (const [text, lang] of [
      ['x', 'ts'],
      ['f(1)', 'python'],
      ['`a${b}`', 'js'],
      ['f"{x}"', 'python'],
      ['$"{x}"', 'csharp'],
      ['[x, 1]', 'ts'],
      ['True', 'ts'],
      // Triple-quoted strings, and chars, runes and lifetimes: never read as strings.
      ['"""doc"""', 'python'],
      ["'''doc'''", 'python'],
      ["'a'", 'java'],
      ["'a'", 'csharp'],
      ["'a'", 'go'],
      ["'\\n'", 'rust'],
    ] as const) {
      expect(parseLiteral(text, lang), text).toBeUndefined();
    }
  });

  it('compares values, not spellings, and writes them in the assertion’s style', () => {
    expect(literalKey(parseLiteral('6.0', 'python') as number)).toBe(literalKey(6));
    expect(literalKey(-0)).toBe(literalKey(0));
    expect(formatLiteral('a"b', 'go')).toBe('"a\\"b"');
    expect(formatLiteral('ab', 'ts', "'x'")).toBe("'ab'");
    expect(formatLiteral(false, 'python')).toBe('False');
    expect(formatLiteral(null, 'go')).toBe('nil');
    expect(formatLiteral(3, 'python', '2.5')).toBe('3.0');
    expect(formatLiteral([1, 2], 'go', '[]int{3}')).toBe('[]int{1, 2}');
    expect(formatLiteral([1, 2], 'rust', 'vec![3]')).toBe('vec![1, 2]');
  });

  it('splits a call into its callee and arguments', () => {
    expect(splitCall('f(1, g(2), "a,b")')).toEqual({ head: 'f', args: ['1', 'g(2)', '"a,b"'] });
    expect(splitCall('Calc.clamp()')).toEqual({ head: 'Calc.clamp', args: [] });
    expect(splitCall('x')).toBeUndefined();
  });
});

interface Case {
  lang: string;
  file: string;
  plugin: () => LanguagePlugin;
  create: () => Promise<RegionExtractor>;
  source: string;
  /** [test, call, expected] per assertion found, in order. */
  expected: [string, string, unknown][];
}

const CASES: Case[] = [
  {
    lang: 'ts',
    file: 'src/calc.test.ts',
    plugin: typescriptPlugin,
    create: createTypeScriptExtractor,
    source: `describe('clamp', () => {
  it('raises', () => {
    expect(clamp(-3, 1, 10)).toBe(1);
    expect(slug('A B')).toEqual('a-b');
    expect(clamp(x, 1, 10)).toBe(1);
    assert.strictEqual(total([1, 2]), 3);
    expect(total([])).toBeGreaterThan(0);
  });
});`,
    expected: [
      ['clamp > raises', 'clamp(-3, 1, 10)', 1],
      ['clamp > raises', "slug('A B')", 'a-b'],
      ['clamp > raises', 'total([1, 2])', 3],
    ],
  },
  {
    lang: 'js',
    file: 'src/calc.test.js',
    plugin: javascriptPlugin,
    create: createJavaScriptExtractor,
    source: `test('adds', () => {
  expect(total([1, 2, 3])).toStrictEqual(6);
});`,
    expected: [['adds', 'total([1, 2, 3])', 6]],
  },
  {
    lang: 'python',
    file: 'tests/test_calc.py',
    plugin: pythonPlugin,
    create: createPythonExtractor,
    source: `def test_adds():
    assert total([1, 2, 3]) == 6
    assert clamp(5, 1, 10) != 4
    self.assertEqual(parse("1,2"), [1, 2])
`,
    expected: [
      ['test_adds', 'total([1, 2, 3])', 6],
      ['test_adds', 'parse("1,2")', [1, 2]],
    ],
  },
  {
    lang: 'go',
    file: 'calc_test.go',
    plugin: goPlugin,
    create: createGoExtractor,
    source: `package calc

func TestClamp(t *testing.T) {
	if got := Clamp(5, 1, 10); got != 5 {
		t.Fatal()
	}
	assert.Equal(t, "a-b", calc.Slug("A B"))
	if got := Clamp(5, 1, 10); other != 5 {
		t.Fatal()
	}
}`,
    expected: [
      ['TestClamp', 'Clamp(5, 1, 10)', 5],
      ['TestClamp', 'calc.Slug("A B")', 'a-b'],
    ],
  },
  {
    lang: 'rust',
    file: 'tests/calc.rs',
    plugin: rustPlugin,
    create: createRustExtractor,
    source: `#[test]
fn adds() {
    assert_eq!(total(&[1, 2, 3]), 6);
    assert_eq!(clamp(-3, 1, 10), 1);
    assert!(clamp(1, 1, 2) == 1);
}`,
    expected: [
      ['adds', 'total(&[1, 2, 3])', 6],
      ['adds', 'clamp(-3, 1, 10)', 1],
    ],
  },
  {
    lang: 'java',
    file: 'src/test/java/calc/CalcTest.java',
    plugin: javaPlugin,
    create: createJavaExtractor,
    source: `class CalcTest {
  @Test
  void raises() {
    assertEquals(1, Calc.clamp(-3, 1, 10));
    Assertions.assertEquals("a-b", Calc.slug("A B"));
    assertEquals(1, Calc.clamp(x, 1, 10));
  }
}`,
    expected: [
      ['raises', 'Calc.clamp(-3, 1, 10)', 1],
      ['raises', 'Calc.slug("A B")', 'a-b'],
    ],
  },
  {
    lang: 'csharp',
    file: 'CalcTests.cs',
    plugin: csharpPlugin,
    create: createCSharpExtractor,
    source: `public class CalcTests
{
    [Fact]
    public void Raises() => Assert.Equal(1, Calc.Clamp(-3, 1, 10));

    [Fact]
    public void Adds()
    {
        Assert.Equal(6, Calc.Total(new[] { 1, 2, 3 }));
    }
}`,
    expected: [
      ['Raises', 'Calc.Clamp(-3, 1, 10)', 1],
      ['Adds', 'Calc.Total(new[] { 1, 2, 3 })', 6],
    ],
  },
];

describe.each(CASES)('literal assertions: $lang', (c) => {
  it('finds calls with literal arguments compared with a literal, and nothing else', async () => {
    const extractor = await c.create();
    const found = findLiteralAssertions(extractor, c.plugin(), c.file, c.source);
    expect(found.map((a) => [a.test, a.call, a.expected])).toEqual(c.expected);
  });
});
