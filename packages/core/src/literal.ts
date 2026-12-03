// Literal values in test assertions (spec section 10.2): numbers, strings, booleans, null and
// lists of literals, read from source text in any of naur's languages. Options of a
// predict-output drill are compared by literalKey, so "6", "6.0" and "+6" are one answer. Pure.
import { z } from 'zod';
import type { LangId } from './types.ts';

export type LiteralValue = number | string | boolean | null | LiteralValue[];

/** A literal value read back from disk (the regions cache, the mutant cache). */
export const LiteralValueSchema: z.ZodType<LiteralValue> = z.lazy(() =>
  z.union([z.number(), z.string(), z.boolean(), z.null(), z.array(LiteralValueSchema)]),
);

/** Splits text at top-level separators, outside quotes and brackets. */
export function splitTopLevel(text: string, separator = ','): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = undefined;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === separator && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last !== '' || parts.length > 0) parts.push(last);
  return parts;
}

function decodeEscapes(body: string): string | undefined {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i] as string;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = body[++i];
    const simple: Record<string, string> = {
      n: '\n',
      t: '\t',
      r: '\r',
      '0': '\0',
      '\\': '\\',
      '"': '"',
      "'": "'",
      '`': '`',
    };
    if (n !== undefined && simple[n] !== undefined) out += simple[n];
    else if (n === 'u' || n === 'x') {
      const m = /^\{([0-9a-fA-F]+)\}|^([0-9a-fA-F]{4})/.exec(body.slice(i + 1));
      const hex = n === 'x' ? /^[0-9a-fA-F]{2}/.exec(body.slice(i + 1))?.[0] : (m?.[1] ?? m?.[2]);
      if (!hex) return undefined;
      out += String.fromCodePoint(Number.parseInt(hex, 16));
      i += n === 'x' ? 2 : (m?.[0].length ?? 0);
    } else return undefined;
  }
  return out;
}

const NUMBER =
  /^([-+])?\s*(\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][-+]?\d+)?)(?:_?(?:[iu](?:8|16|32|64|128|size)|f32|f64)|[lLfFdDmMuU]{1,2})?$/;

/** The value of a literal's source text, or undefined when it is not a literal naur reads. */
export function parseLiteral(text: string, lang: LangId): LiteralValue | undefined {
  let t = text.trim();
  if (t === 'true' || (lang === 'python' && t === 'True')) return true;
  if (t === 'false' || (lang === 'python' && t === 'False')) return false;
  if ((lang === 'ts' || lang === 'js') && (t === 'null' || t === 'undefined')) return null;
  if (lang === 'python' && t === 'None') return null;
  if (lang === 'go' && t === 'nil') return null;
  if ((lang === 'java' || lang === 'csharp') && t === 'null') return null;
  if (lang === 'rust' && t === 'None') return null;
  const number = NUMBER.exec(t);
  if (number) {
    const value = Number((number[2] as string).replaceAll('_', ''));
    if (!Number.isFinite(value)) return undefined;
    return number[1] === '-' ? (value === 0 ? 0 : -value) : value;
  }
  // Strings: no interpolation (f"…", $"…", `…${…}`), no byte strings.
  // Python's triple-quoted strings are not read (their quotes would be taken for the string's).
  if (lang === 'python' && /^[rR]?("""|''')/.test(t)) return undefined;
  // In Go, Rust, Java and C# single quotes are a char, rune or lifetime: never a string.
  if (lang !== 'ts' && lang !== 'js' && lang !== 'python' && t.startsWith("'")) return undefined;
  if (lang === 'python') t = t.replace(/^[rR](?=["'])/, 'r');
  // A raw string: an r prefix (Python, Rust) is dropped; a Go `…` string has no prefix.
  const prefixed = t.startsWith('r"') || t.startsWith("r'");
  const raw = prefixed || (lang === 'go' && t.startsWith('`'));
  const body = prefixed ? t.slice(1) : t;
  const q = body[0];
  if ((q === '"' || q === "'" || q === '`') && body.length >= 2 && body.endsWith(q)) {
    if (q === '`' && lang !== 'ts' && lang !== 'js' && lang !== 'go') return undefined;
    if (q === '`' && body.includes('${')) return undefined;
    // Rust r'…' is not a string either.
    if (q === "'" && lang === 'rust') return undefined;
    const inner = body.slice(1, -1);
    if (lang === 'go' && q === '`') return inner;
    return raw ? inner : decodeEscapes(inner);
  }
  if (lang === 'csharp' && t.startsWith('@"') && t.endsWith('"'))
    return t.slice(2, -1).replaceAll('""', '"');
  // Lists: [a, b] (JS, Python, Rust), &[..], vec![..], Go []T{..}, Java new T[] {..}, C# new[] {..}.
  const list =
    /^(?:&|vec!)?\[([\s\S]*)\]$/.exec(t) ??
    /^\[\]\w+\{([\s\S]*)\}$/.exec(t) ??
    /^new\s*(?:\w+)?\s*\[\]\s*\{([\s\S]*)\}$/.exec(t);
  if (list) {
    const items = splitTopLevel(list[1] as string).filter(
      (s, i, all) => !(s === '' && i === all.length - 1),
    );
    const values = items.map((i) => parseLiteral(i, lang));
    return values.every((v) => v !== undefined) ? (values as LiteralValue[]) : undefined;
  }
  return undefined;
}

/** A canonical key: equal values give equal keys ("6" and "6.0", "-0" and "0"). */
export function literalKey(value: LiteralValue): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    typeof v === 'number' && Object.is(v, -0) ? 0 : v,
  );
}

/**
 * A value written the way `example` (the assertion's own expected literal) writes things:
 * its quote character, its list syntax, the language's booleans and null.
 */
export function formatLiteral(value: LiteralValue, lang: LangId, example = ''): string {
  if (value === null) {
    return {
      ts: 'null',
      js: 'null',
      python: 'None',
      go: 'nil',
      rust: 'None',
      java: 'null',
      csharp: 'null',
    }[lang];
  }
  if (typeof value === 'boolean') {
    return lang === 'python' ? (value ? 'True' : 'False') : String(value);
  }
  if (typeof value === 'number') {
    const isFloatExample = /\d\.\d/.test(example);
    return isFloatExample && Number.isInteger(value) ? value.toFixed(1) : String(value);
  }
  if (typeof value === 'string') {
    const quote =
      /^['`]/.test(example.trim()) && lang !== 'go' ? (example.trim()[0] as string) : '"';
    const escaped = value
      .replaceAll('\\', '\\\\')
      .replaceAll(quote, `\\${quote}`)
      .replaceAll('\n', '\\n')
      .replaceAll('\t', '\\t');
    return `${quote}${escaped}${quote}`;
  }
  const first = value.find((v) => v !== undefined);
  const inner = value
    .map((v) =>
      formatLiteral(v, lang, first === undefined ? '' : example.replace(/^[^[{]*[[{]/, '')),
    )
    .join(', ');
  const t = example.trim();
  // "new int[] {", "new[] {", "[]int{": written so that runs of spaces match one way only.
  const brace = /^(\[\]\w+|new(?:\s*\w+)?\s*\[\])\s*\{/.exec(t);
  if (brace) return `${brace[0]}${inner}}`;
  const prefix = /^(&|vec!)/.exec(t)?.[0] ?? '';
  return `${prefix}[${inner}]`;
}

/** The source of everything that reads a literal: for cache keys. */
export const LITERAL_LOGIC = [splitTopLevel, decodeEscapes, String(NUMBER), parseLiteral].join(
  '\n',
);
