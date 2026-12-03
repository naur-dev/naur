// Syntax highlighting for the drill screen (spec section 15.2): a small lexer per language
// family that marks keywords, strings, comments, numbers and called names. It works line by
// line and carries block comments and multi-line strings across lines. It never needs the
// code to parse, so a mutant highlights exactly like the original. Pure.
import type { LangId } from '@naur/core';

export type TokenKind = 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'call';
export interface Token {
  text: string;
  kind: TokenKind;
}

const KEYWORDS: Record<LangId, string> = {
  ts: 'abstract as async await break case catch class const continue default delete do else enum export extends false finally for from function get if implements import in instanceof interface let new null of private protected public readonly return set static super switch this throw true try type typeof undefined var void while yield',
  js: 'async await break case catch class const continue default delete do else export extends false finally for from function get if import in instanceof let new null of return set static super switch this throw true try typeof undefined var void while yield',
  python:
    'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return self True try while with yield',
  go: 'break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var',
  rust: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
  java: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for if implements import instanceof int interface long new null package private protected public return short static super switch synchronized this throw throws true try void volatile while var',
  csharp:
    'abstract as async await base bool break byte case catch char class const continue decimal default delegate do double else enum event false finally float for foreach if in int interface internal is lock long namespace new null object out override params private protected public readonly ref return sealed short static string struct switch this throw true try typeof uint ulong using var virtual void while',
};
const keywordSets = new Map<LangId, Set<string>>();
function keywordsOf(lang: LangId): Set<string> {
  let set = keywordSets.get(lang);
  if (!set) {
    set = new Set(KEYWORDS[lang].split(' '));
    keywordSets.set(lang, set);
  }
  return set;
}

/** What is still open at the end of a line: a block comment or a multi-line string. */
type Carry = { kind: 'comment'; close: string } | { kind: 'string'; close: string } | undefined;

const lineComment = (lang: LangId) => (lang === 'python' ? '#' : '//');
const hasBlockComments = (lang: LangId) => lang !== 'python';

/** Tokens for each line of `lines`, in order. Joining a line's tokens gives the line back. */
export function highlightLines(lines: readonly string[], lang: LangId): Token[][] {
  const keywords = keywordsOf(lang);
  let carry: Carry;
  return lines.map((line) => {
    const tokens: Token[] = [];
    const push = (text: string, kind: TokenKind) => {
      if (text === '') return;
      const last = tokens.at(-1);
      if (last && last.kind === kind) last.text += text;
      else tokens.push({ text, kind });
    };
    let i = 0;
    if (carry) {
      const end = line.indexOf(carry.close);
      if (end === -1) {
        push(line, carry.kind);
        return tokens;
      }
      push(line.slice(0, end + carry.close.length), carry.kind);
      i = end + carry.close.length;
      carry = undefined;
    }
    while (i < line.length) {
      const rest = line.slice(i);
      if (rest.startsWith(lineComment(lang))) {
        push(rest, 'comment');
        break;
      }
      if (hasBlockComments(lang) && rest.startsWith('/*')) {
        const end = rest.indexOf('*/', 2);
        if (end === -1) {
          push(rest, 'comment');
          carry = { kind: 'comment', close: '*/' };
          break;
        }
        push(rest.slice(0, end + 2), 'comment');
        i += end + 2;
        continue;
      }
      // Strings: Python triple quotes, then ', " and ` (a char or lifetime in Rust is short).
      const triple = lang === 'python' ? /^[rRbBfFuU]{0,2}("""|''')/.exec(rest) : null;
      if (triple) {
        const quote = triple[1] as string;
        const end = rest.indexOf(quote, triple[0].length);
        if (end === -1) {
          push(rest, 'string');
          carry = { kind: 'string', close: quote };
          break;
        }
        push(rest.slice(0, end + 3), 'string');
        i += end + 3;
        continue;
      }
      const quoted = /^(?:[rbfu$@]{0,2})(["'`])/i.exec(rest);
      if (quoted && !(lang === 'rust' && quoted[1] === "'" && /^'[A-Za-z_]\w*(?!')/.test(rest))) {
        const quote = quoted[1] as string;
        let j = quoted[0].length;
        const raw = /^[rR@]/.test(rest) || (quote === '`' && lang === 'go');
        while (j < rest.length && rest[j] !== quote) j += !raw && rest[j] === '\\' ? 2 : 1;
        if (j >= rest.length && quote === '`') {
          push(rest, 'string');
          carry = { kind: 'string', close: '`' };
          break;
        }
        push(rest.slice(0, j + 1), 'string');
        i += j + 1;
        continue;
      }
      const number = /^(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][-+]?\d+)?)\w*/.exec(
        rest,
      );
      if (number && !/\w/.test(line[i - 1] ?? '')) {
        push(number[0], 'number');
        i += number[0].length;
        continue;
      }
      const word = /^[A-Za-z_$][\w$]*/.exec(rest);
      if (word) {
        const w = word[0];
        const after = rest.slice(w.length);
        const kind: TokenKind = keywords.has(w)
          ? 'keyword'
          : /^\s*(?:!\s*)?(?:::<[^>]*>\s*)?\(/.test(after)
            ? 'call'
            : 'plain';
        push(w, kind);
        i += w.length;
        continue;
      }
      push(rest[0] as string, 'plain');
      i++;
    }
    return tokens;
  });
}
