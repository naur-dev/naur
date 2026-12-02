// The mutation engine (spec section 10.1, "Generation"): every single-change mutant of a region.
// The language's queries/mutations.scm says where operators apply; this file decides what each
// change is, and leaves out logging calls, string contents, comments and assertions.
//
// A mutant exists only in memory here. It is written to disk only inside a temporary worktree
// (CLAUDE.md rule 2), and cached only as an operator ID and a location (section 10.6).
import {
  type LangId,
  type LanguagePlugin,
  MUTATION_OPERATORS,
  type MutationOperatorId,
  type Node,
  type QueryMatch,
  type Region,
  type RegionExtractor,
} from '@naur/core';

export interface Mutation {
  /**
   * Stable for the same region text: operator, span relative to the region's first line, and
   * variant. Holds no source text, so it can be cached (section 10.6).
   */
  id: string;
  operator: MutationOperatorId;
  difficulty: 'easy' | 'medium' | 'hard';
  /** The replaced span, as string offsets into the file's source. */
  start: number;
  end: number;
  original: string;
  replacement: string;
  /** 1-based lines of the changed span in the file. */
  startLine: number;
  endLine: number;
}

/** The file's source with one mutation applied. */
export function applyMutation(source: string, mutation: Mutation): string {
  return source.slice(0, mutation.start) + mutation.replacement + source.slice(mutation.end);
}

const SWAP: Record<string, Record<string, string>> = {
  relational: { '<': '<=', '<=': '<', '>': '>=', '>=': '>' },
  equality: {
    '==': '!=',
    '!=': '==',
    '===': '!==',
    '!==': '===',
    is: 'is not',
    'is not': 'is',
  },
  connector: { '&&': '||', '||': '&&', and: 'or', or: 'and' },
  arithmetic: { '+': '-', '-': '+', '*': '/', '/': '*' },
  check: { '!=': '==', '==': '!=' },
};

const LITERALS: Record<string, string> = {
  '0': '1',
  '1': '0',
  true: 'false',
  false: 'true',
  True: 'False',
  False: 'True',
};

const CALL_TYPES = new Set([
  'call_expression',
  'call',
  'method_invocation',
  'invocation_expression',
  'macro_invocation',
  'new_expression',
  'object_creation_expression',
]);
const FUNCTION_TYPES = new Set([
  'function_declaration',
  'function_expression',
  'function',
  'arrow_function',
  'method_definition',
  'generator_function_declaration',
  'function_definition',
  'function_item',
  'closure_expression',
  'method_declaration',
  'constructor_declaration',
  'func_literal',
  'local_function_statement',
  'lambda_expression',
]);
const NEVER_INSIDE = new Set(['assert_statement']);
const LOGGING_OBJECT =
  /^(console|logger|log|logging|slog|tracing|System\.(out|err)|Console|Debug|Trace)\s*(\.|::)/;
const LOGGING_NAMES = new Set([
  'print',
  'println',
  'printf',
  'eprint',
  'eprintln',
  'dbg',
  'pprint',
  'info',
  'warn',
  'debug',
  'trace',
]);
const LOGGING_MACROS = new Set(['error', 'log', 'format_args', 'write', 'writeln']);

/** The text a call is made through: `console.log`, `self.save`, `println`, `Assert.Equal`. */
function calleeText(call: Node): string {
  if (call.type === 'macro_invocation') return call.childForFieldName('macro')?.text ?? '';
  if (call.type === 'method_invocation') {
    const object = call.childForFieldName('object')?.text;
    const name = call.childForFieldName('name')?.text ?? '';
    return object ? `${object}.${name}` : name;
  }
  return (
    (
      call.childForFieldName('function') ??
      call.childForFieldName('constructor') ??
      call.childForFieldName('type') ??
      call.firstNamedChild
    )?.text.replace(/\s+/g, '') ?? ''
  );
}

function lastName(callee: string): string {
  return callee.split(/\.|::|->/).at(-1) ?? callee;
}

/** Plain print calls; a method called `info` on an arbitrary object is not logging. */
const BARE_PRINTS = new Set(['print', 'println', 'printf', 'pprint', 'eprint', 'eprintln', 'dbg']);

export function isLoggingCall(call: Node): boolean {
  const callee = calleeText(call);
  if (LOGGING_OBJECT.test(callee) || /^fmt\.(F?Print)/.test(callee)) return true;
  if (call.type === 'macro_invocation') {
    const name = lastName(callee);
    return LOGGING_NAMES.has(name) || LOGGING_MACROS.has(name);
  }
  return BARE_PRINTS.has(callee);
}

/** Removes argument lists, so `expect(x + 1).toBe` reads as `expect.toBe`. */
function withoutArguments(callee: string): string {
  let text = callee;
  for (let previous = ''; previous !== text; ) {
    previous = text;
    text = text.replace(/\([^()]*\)/g, '');
  }
  return text;
}

export function isAssertionCall(call: Node): boolean {
  const segments = withoutArguments(calleeText(call)).split(/\.|::|->/);
  return (
    segments.some((s) => /^assert/i.test(s)) ||
    segments[0] === 'expect' ||
    segments.at(-1) === 'expect' ||
    segments.some((s) => /^(should|must)$/i.test(s))
  );
}

/** True if a mutation inside `node` is not allowed (logging, assertion, string, comment). */
export function isExcluded(node: Node): boolean {
  for (let n: Node | null = node; n; n = n.parent) {
    if (/string|comment|char_literal|template/.test(n.type) && n.id !== node.id) return true;
    if (NEVER_INSIDE.has(n.type)) return true;
    if (CALL_TYPES.has(n.type) && (isLoggingCall(n) || isAssertionCall(n))) return true;
  }
  return false;
}

function enclosingFunction(node: Node): Node | null {
  for (let n = node.parent; n; n = n.parent) if (FUNCTION_TYPES.has(n.type)) return n;
  return null;
}

/** Go's zero value written the way a person would: 0, "", false, nil, else *new(T). */
export function goZero(type: string): string {
  if (/^(u?int(8|16|32|64)?|uintptr|byte|rune|float(32|64)|complex(64|128))$/.test(type))
    return '0';
  if (type === 'string') return '""';
  if (type === 'bool') return 'false';
  if (/^(error|any|interface\s*\{\s*\})$|^(\*|\[\]|map\[|chan\b|func\b)/.test(type)) return 'nil';
  return `*new(${type})`;
}

/** Rust's zero value for a return type, written the usual way. */
export function rustZero(type: string): string {
  if (/^[iu](8|16|32|64|128|size)$/.test(type)) return '0';
  if (/^f(32|64)$/.test(type)) return '0.0';
  if (type === 'bool') return 'false';
  if (type === 'String') return 'String::new()';
  if (/^Option\s*</.test(type)) return 'None';
  if (/^Vec\s*</.test(type)) return 'Vec::new()';
  return 'Default::default()';
}

/** n → n + 1, with parentheses only when n has operators that would bind differently. */
export function plusOne(text: string): string {
  return /^[\w$.:[\]()]+$/.test(text) ? `${text} + 1` : `(${text}) + 1`;
}

/**
 * The span and replacement that remove a call statement. A statement alone on its line goes
 * with its line, so no blank line gives it away; in Python a block that would be left empty
 * gets `pass`.
 */
function removal(
  statement: Node,
  source: string,
  lang: LangId,
  regionEnd: number,
): { start: number; end: number; text: string } {
  const start = statement.startIndex;
  const end = statement.endIndex;
  const block = statement.parent;
  if (
    lang === 'python' &&
    block &&
    block.namedChildren.filter((c) => c && !/comment/.test(c.type)).length === 1
  ) {
    return { start, end, text: 'pass' };
  }
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const newline = source.indexOf('\n', end);
  const lineEnd = newline === -1 ? source.length : newline;
  const alone =
    source.slice(lineStart, start).trim() === '' &&
    source.slice(end, lineEnd).replace(/\r$/, '').trim() === '';
  if (!alone) return { start, end, text: '' };
  // Take the line's own newline, or the one before it when the line ends the region.
  if (newline !== -1 && newline + 1 <= regionEnd)
    return { start: lineStart, end: newline + 1, text: '' };
  return { start: Math.max(0, lineStart - 1), end: lineEnd, text: '' };
}

/** The zero value `return x` is replaced with, or undefined when there is no safe one. */
export function zeroValue(lang: LangId, returned: Node): string | undefined {
  const fn = enclosingFunction(returned);
  switch (lang) {
    case 'python':
      return 'None';
    case 'rust':
      return rustZero(fn?.childForFieldName('return_type')?.text ?? '');
    case 'csharp':
      return 'default';
    case 'js':
      return 'null';
    case 'ts': {
      const type = fn?.childForFieldName('return_type')?.text.replace(/^:\s*/, '') ?? '';
      if (type === 'boolean') return 'false';
      if (type === 'number') return '0';
      if (type === 'string') return "''";
      return 'null';
    }
    case 'java': {
      const type = fn?.childForFieldName('type')?.text ?? '';
      if (/^(int|long|short|byte|double|float)$/.test(type)) return '0';
      if (type === 'boolean') return 'false';
      if (type === 'void' || type === 'char') return undefined;
      return 'null';
    }
    case 'go': {
      const result = fn?.childForFieldName('result');
      if (!result) return undefined;
      if (result.type !== 'parameter_list') return goZero(result.text);
      const params = result.namedChildren.filter((c) => c?.type === 'parameter_declaration');
      const only = params.length === 1 ? params[0]?.childForFieldName('type') : undefined;
      return only ? goZero(only.text) : undefined;
    }
  }
}

const LITERAL_TYPE = /literal|^number$|^integer$|^float$|^string$|^true$|^false$|^none$|^nil$/;

/** f(a, b) → f(b, a): the first adjacent pair of literals of one kind, or of two names. */
function argumentSwap(
  args: Node,
  source: string,
): { start: number; end: number; text: string } | undefined {
  const list = args.namedChildren.filter((c): c is Node => c !== null && !/comment/.test(c.type));
  const inner = (n: Node) => (n.type === 'argument' ? (n.firstNamedChild ?? n) : n);
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i] as Node;
    const b = list[i + 1] as Node;
    const ia = inner(a);
    const ib = inner(b);
    const sameKind =
      ia.type === ib.type && (LITERAL_TYPE.test(ia.type) || ia.type === 'identifier');
    if (!sameKind || a.text === b.text || a.type !== b.type) continue;
    const between = source.slice(a.endIndex, b.startIndex);
    return { start: a.startIndex, end: b.endIndex, text: `${b.text}${between}${a.text}` };
  }
  return undefined;
}

/** Offsets of the first character of `startLine` and the end of `endLine` (1-based). */
export function lineSpan(source: string, startLine: number, endLine: number): [number, number] {
  let offset = 0;
  let line = 1;
  let start = 0;
  while (line <= endLine) {
    if (line === startLine) start = offset;
    const next = source.indexOf('\n', offset);
    if (next === -1) return [start, source.length];
    if (line === endLine) return [start, next];
    offset = next + 1;
    line++;
  }
  return [start, source.length];
}

interface Candidate {
  operator: MutationOperatorId;
  node: Node;
  start: number;
  end: number;
  replacement: string;
}

const OPERATOR_FOR: Record<string, MutationOperatorId> = {
  relational: 'boundary',
  equality: 'equality-flip',
  connector: 'connector-swap',
  arithmetic: 'arithmetic-swap',
  negation: 'negation-removal',
  literal: 'literal-change',
  return: 'return-value',
  call: 'call-removal',
  arguments: 'argument-swap',
  condition: 'condition-forcing',
  bound: 'off-by-one',
  check: 'check-flip',
  try: 'check-flip',
};

/** Error handling first, so `err != nil` is a check flip rather than a plain equality flip. */
const PRIORITY: MutationOperatorId[] = ['check-flip'];

function candidatesOf(
  match: QueryMatch,
  lang: LangId,
  source: string,
  regionEnd: number,
): Candidate[] {
  const byName = new Map(match.captures.map((c) => [c.name, c.node]));
  const out: Candidate[] = [];
  for (const capture of match.captures) {
    const { name, node } = capture;
    if (name.startsWith('_') || name.includes('.')) continue;
    const operator = OPERATOR_FOR[name];
    if (!operator) continue;
    const text = node.text.replace(/\s+/g, ' ');
    const add = (replacement: string, start = node.startIndex, end = node.endIndex) =>
      out.push({ operator, node, start, end, replacement });
    switch (name) {
      case 'relational':
      case 'equality':
      case 'connector':
      case 'arithmetic':
      case 'check': {
        const swapped = SWAP[name]?.[text];
        if (swapped) add(swapped);
        break;
      }
      case 'negation':
      case 'try': {
        const operand = byName.get(`${name}.operand`);
        if (operand) add(operand.text);
        break;
      }
      case 'literal': {
        const changed = LITERALS[node.text];
        if (changed) add(changed);
        break;
      }
      case 'return': {
        const zero = zeroValue(lang, node);
        if (zero !== undefined && zero !== node.text) add(zero);
        break;
      }
      case 'call': {
        const callee = byName.get('call.callee');
        const call = callee?.parent;
        if (call && (isLoggingCall(call) || isAssertionCall(call))) break;
        const cut = removal(node, source, lang, regionEnd);
        add(cut.text, cut.start, cut.end);
        break;
      }
      case 'arguments': {
        const swap = argumentSwap(node, source);
        if (swap) add(swap.text, swap.start, swap.end);
        break;
      }
      case 'condition': {
        if (/^(let_condition|let_chain)$/.test(node.type)) break;
        const [yes, no] = lang === 'python' ? ['True', 'False'] : ['true', 'false'];
        if (node.text !== yes) add(yes);
        if (node.text !== no) add(no);
        break;
      }
      case 'bound':
        add(plusOne(node.text));
        break;
    }
  }
  return out;
}

export interface FindMutationsInput {
  extractor: RegionExtractor;
  plugin: LanguagePlugin;
  file: string;
  source: string;
  region: Pick<Region, 'startLine' | 'endLine'>;
}

/**
 * Every single-change mutant of a region, in source order. Mutants that would not parse are
 * left out (a syntax error is not a bug to find), as are duplicates of the same change.
 */
export function findMutations(input: FindMutationsInput): Mutation[] {
  const { extractor, plugin, file, source, region } = input;
  const [regionStart, regionEnd] = lineSpan(source, region.startLine, region.endLine);
  const allowed = new Set(plugin.mutators.map((m) => m.id));
  const candidates = extractor.matches(file, source, plugin.mutationQuery, (matches) => {
    const found: Omit<Mutation, 'id'>[] = [];
    for (const match of matches) {
      for (const c of candidatesOf(match, plugin.id, source, regionEnd)) {
        if (!allowed.has(c.operator)) continue;
        if (c.start < regionStart || c.end > regionEnd) continue;
        if (isExcluded(c.node)) continue;
        found.push({
          operator: c.operator,
          difficulty: MUTATION_OPERATORS[c.operator].difficulty,
          start: c.start,
          end: c.end,
          original: source.slice(c.start, c.end),
          replacement: c.replacement,
          startLine: lineOf(source, c.start),
          endLine: lineOf(source, Math.max(c.start, c.end - 1)),
        });
      }
    }
    return found;
  });

  // One mutant per distinct change; error handling wins over the plain operator it overlaps.
  const unique = new Map<string, Omit<Mutation, 'id'>>();
  for (const c of candidates) {
    const key = `${c.start}:${c.end}:${c.replacement}`;
    const previous = unique.get(key);
    if (!previous || PRIORITY.includes(c.operator)) unique.set(key, c);
  }
  const ordered = [...unique.values()].sort(
    (a, b) => a.start - b.start || a.end - b.end || (a.replacement < b.replacement ? -1 : 1),
  );
  // If the file already has a syntax error, the parse check cannot tell mutants apart.
  const checkSyntax = !extractor.hasSyntaxError(file, source);
  const variants = new Map<string, number>();
  const mutations: Mutation[] = [];
  for (const m of ordered) {
    if (m.original === m.replacement) continue;
    const mutation = { ...m, id: '' };
    if (checkSyntax && extractor.hasSyntaxError(file, applyMutation(source, mutation))) continue;
    const base = `${m.operator}:${m.start - regionStart}:${m.end - regionStart}`;
    const variant = variants.get(base) ?? 0;
    variants.set(base, variant + 1);
    mutation.id = `${base}:${variant}`;
    mutations.push(mutation);
  }
  return mutations;
}

function lineOf(source: string, offset: number): number {
  let line = 1;
  for (let i = source.indexOf('\n'); i !== -1 && i < offset; i = source.indexOf('\n', i + 1)) {
    line++;
  }
  return line;
}
