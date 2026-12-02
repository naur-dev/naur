// Test assertions that call a function with literal arguments and compare its result to a
// literal (spec section 10.2): expect(slugify("A B")).toBe("a-b"), assert parse("1,2") == [1, 2],
// assertEquals(5, Calc.clamp(5, 1, 10)). Each language's queries/literal-asserts.scm captures
// @assert.call and @assert.expected (Rust: @assert.tokens, the macro's token tree).

import type { Node } from 'web-tree-sitter';
import { splitCallee } from './callgraph.ts';
import { LITERAL_LOGIC, type LiteralValue, parseLiteral, splitTopLevel } from './literal.ts';
import type { RegionExtractor } from './regions/extract.ts';
import type { LangId, LanguagePlugin } from './types.ts';

export interface LiteralAssertion {
  /** 1-based line of the assertion. */
  line: number;
  /**
   * The test it belongs to, as runners name it: "describe > it" titles for JS, the test
   * function's name elsewhere. Matched against the end of failing test names.
   */
  test: string;
  /** The call exactly as written: "clamp(5, 1, 10)". */
  call: string;
  callee: { name: string; qualifier?: string };
  args: LiteralValue[];
  expected: LiteralValue;
  /** The expected literal exactly as written. */
  expectedText: string;
}

/** Splits "f(1, 2)" into "f" and its arguments; undefined unless it ends in one argument list. */
export function splitCall(text: string): { head: string; args: string[] } | undefined {
  const t = text.trim();
  if (!t.endsWith(')')) return undefined;
  let depth = 0;
  for (let i = t.length - 1; i >= 0; i--) {
    const c = t[i];
    if (c === ')') depth++;
    else if (c === '(') depth--;
    if (depth === 0) {
      const head = t.slice(0, i).trim();
      return head ? { head, args: splitTopLevel(t.slice(i + 1, -1)) } : undefined;
    }
  }
  return undefined;
}

const TEST_BLOCKS = new Set(['it', 'test', 'describe']);
const FUNCTIONS = new Set([
  'function_definition',
  'function_declaration',
  'method_declaration',
  'function_item',
  'local_function_statement',
]);

/** The runner's name for the test containing `node`. */
function testNameOf(node: Node, lang: LangId): string {
  if (lang === 'ts' || lang === 'js') {
    const titles: string[] = [];
    for (let n: Node | null = node.parent; n; n = n.parent) {
      if (n.type !== 'call_expression') continue;
      const fn = n.childForFieldName('function');
      const first = n.childForFieldName('arguments')?.namedChildren[0];
      if (fn?.type === 'identifier' && TEST_BLOCKS.has(fn.text) && first?.type === 'string') {
        titles.unshift(first.text.slice(1, -1));
      }
    }
    return titles.join(' > ');
  }
  for (let n: Node | null = node.parent; n; n = n.parent) {
    if (FUNCTIONS.has(n.type)) return n.childForFieldName('name')?.text ?? '';
  }
  return '';
}

function read(
  lang: LangId,
  callText: string,
  expectedText: string,
  line: number,
  test: string,
): LiteralAssertion | undefined {
  const call = splitCall(callText);
  if (!call) return undefined;
  const callee = splitCallee(call.head);
  if (!callee) return undefined;
  const args = call.args.map((a) => parseLiteral(a, lang));
  if (args.some((a) => a === undefined)) return undefined;
  const expected = parseLiteral(expectedText, lang);
  if (expected === undefined) return undefined;
  return {
    line,
    test,
    call: callText.trim(),
    callee,
    args: args as LiteralValue[],
    expected,
    expectedText: expectedText.trim(),
  };
}

/** Every literal assertion in a test file. */
export function findLiteralAssertions(
  extractor: RegionExtractor,
  plugin: LanguagePlugin,
  file: string,
  source: string,
): LiteralAssertion[] {
  const query = plugin.literalAssertQueries.join('\n');
  if (query.trim() === '') return [];
  return extractor.matches(file, source, query, (matches) => {
    const found: LiteralAssertion[] = [];
    for (const match of matches) {
      const byName = new Map(match.captures.map((c) => [c.name, c.node]));
      const tokens = byName.get('assert.tokens');
      const anchor = tokens ?? byName.get('assert.call');
      if (!anchor) continue;
      const line = anchor.startPosition.row + 1;
      const test = testNameOf(anchor, plugin.id);
      let assertion: LiteralAssertion | undefined;
      if (tokens) {
        // Rust: assert_eq!(f(1, 2), 3) keeps its arguments as tokens.
        const parts = splitTopLevel(tokens.text.slice(1, -1));
        if (parts.length === 2)
          assertion = read(plugin.id, parts[0] as string, parts[1] as string, line, test);
      } else {
        const expected = byName.get('assert.expected');
        if (expected) assertion = read(plugin.id, anchor.text, expected.text, line, test);
      }
      if (assertion) found.push(assertion);
    }
    return found;
  });
}

/** The source of everything that finds literal assertions: for cache keys. */
export const ASSERTION_LOGIC = [
  splitCall,
  [...TEST_BLOCKS, ...FUNCTIONS].join(','),
  testNameOf,
  read,
  findLiteralAssertions,
  LITERAL_LOGIC,
].join('\n');
