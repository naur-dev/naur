import { describe, expect, it } from 'vitest';
import { highlightLines, type Token } from './highlight.ts';

const kinds = (tokens: Token[]) =>
  tokens.filter((t) => t.text.trim() !== '').map((t) => [t.kind, t.text.trim()]);

describe('syntax highlighting for the drill screen', () => {
  it('marks keywords, calls, strings, numbers and comments, and keeps every character', () => {
    const line = '  if (x >= 10) return format("a\\"b", 2.5); // done';
    const [tokens] = highlightLines([line], 'ts');
    expect((tokens ?? []).map((t) => t.text).join('')).toBe(line);
    expect(kinds(tokens ?? [])).toEqual([
      ['keyword', 'if'],
      ['plain', '(x >='],
      ['number', '10'],
      ['plain', ')'],
      ['keyword', 'return'],
      ['call', 'format'],
      ['plain', '('],
      ['string', '"a\\"b"'],
      ['plain', ','],
      ['number', '2.5'],
      ['plain', ');'],
      ['comment', '// done'],
    ]);
  });

  it('carries block comments and multi-line strings across lines', () => {
    const lines = highlightLines(['a /* start', 'still', 'end */ b', 'x = `one', 'two` + 1'], 'js');
    expect(lines[1]).toEqual([{ text: 'still', kind: 'comment' }]);
    expect(lines[2]?.[0]).toEqual({ text: 'end */', kind: 'comment' });
    expect(lines[4]?.[0]).toEqual({ text: 'two`', kind: 'string' });
    const py = highlightLines(['s = """doc', 'more"""', '# note'], 'python');
    expect(py[1]).toEqual([{ text: 'more"""', kind: 'string' }]);
    expect(py[2]).toEqual([{ text: '# note', kind: 'comment' }]);
  });

  it('knows each language: Rust lifetimes are not strings, Go raw strings, Python keywords', () => {
    const [rust] = highlightLines(["fn f<'a>(s: &'a str) -> char { 'x' }"], 'rust');
    expect(kinds(rust ?? []).filter(([k]) => k === 'string')).toEqual([['string', "'x'"]]);
    const [go] = highlightLines(['p := `C:\\dir`'], 'go');
    expect(kinds(go ?? []).at(-1)).toEqual(['string', '`C:\\dir`']);
    const [python] = highlightLines(['def f(self): return None'], 'python');
    expect(
      kinds(python ?? [])
        .filter(([k]) => k === 'keyword')
        .map(([, t]) => t),
    ).toEqual(['def', 'self', 'return', 'None']);
  });
});
