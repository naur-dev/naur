// Region rules for Rust (spec section 7).
//
// Regions: `fn` items. Inside an `impl` block, or a trait's default method, a function is a
// method; Rust has no constructors (`fn new` is a method). Nested functions and functions in
// modules are qualified (`parser.parse.digit`, `api.v1.handler`). Attributes such as
// `#[inline]` belong to the span but not to the size.
// Not regions: trait signatures without a body, closures, and test code: functions with a
// test attribute (`#[test]`, `#[tokio::test]`, …) and everything under an item or file that is
// compiled only for tests (`#[cfg(test)]`, `#[cfg(all(test, …))]`, or an inner `#![cfg(test)]`).
// Methods in an impl get a signature (trait and type), so `impl Display for A { fn fmt }` and
// `impl Debug for A { fn fmt }` keep their IDs when the impls are reordered.
import type { Node, RegionCandidate, RegionSyntax } from '@naur/core';

const COMMENTS = new Set(['line_comment', 'block_comment']);

/** Attribute items written directly before an item (comments in between are skipped). */
function leadingAttributes(item: Node): Node[] {
  const attributes: Node[] = [];
  for (let prev = item.previousNamedSibling; prev; prev = prev.previousNamedSibling) {
    if (prev.type === 'attribute_item') attributes.unshift(prev);
    else if (!COMMENTS.has(prev.type)) break;
  }
  return attributes;
}

const compact = (text: string) => text.replace(/\s+/g, '');

/** Splits `a,b(c,d),e` at top-level commas. */
function topLevelArguments(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const c of list) {
    if (c === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    if (c === '(') depth++;
    if (c === ')') depth--;
    current += c;
  }
  if (current) parts.push(current);
  return parts;
}

/** True if a cfg predicate holds only in test builds: `test`, or `all(…)` containing one. */
function requiresTest(predicate: string): boolean {
  if (predicate === 'test') return true;
  const all = /^all\((.*)\)$/.exec(predicate);
  return all ? topLevelArguments(all[1] ?? '').some(requiresTest) : false;
}

/** True for `#[cfg(…)]` or `#![cfg(…)]` attributes whose predicate requires `test`. */
function isTestCfg(attribute: Node): boolean {
  const match = /^#!?\[cfg\((.*)\)\]$/.exec(compact(attribute.text));
  return match ? requiresTest(match[1] ?? '') : false;
}

function isTestAttribute(attribute: Node): boolean {
  return /^#\[(?:\w+::)*test\b/.test(compact(attribute.text)) || isTestCfg(attribute);
}

/** Inner attributes (`#![…]`) at the start of a module body or file. */
function innerAttributes(container: Node): Node[] {
  const body = container.type === 'source_file' ? container : container.childForFieldName('body');
  return (body?.namedChildren ?? []).filter((c): c is Node => c?.type === 'inner_attribute_item');
}

/** True for test functions and anything inside an item or file compiled only for tests. */
function isTestCode(fn: Node): boolean {
  if (leadingAttributes(fn).some(isTestAttribute)) return true;
  for (let p = fn.parent; p; p = p.parent) {
    if (leadingAttributes(p).some(isTestCfg)) return true;
    if ((p.type === 'mod_item' || p.type === 'source_file') && innerAttributes(p).some(isTestCfg)) {
      return true;
    }
  }
  return false;
}

/**
 * The base name of an impl's type, from the syntax tree: `Cart<T>` -> Cart,
 * `&'a mut fmt::Formatter` -> Formatter, `Box<dyn Error>` -> Box, `dyn Shape` -> Shape.
 * Types without a name use a fixed word (`tuple`, `array`, `fn`), so names never contain
 * spaces or punctuation.
 */
function baseTypeName(type: Node | null): string | undefined {
  let t = type;
  while (t) {
    switch (t.type) {
      case 'type_identifier':
      case 'primitive_type':
        return t.text;
      case 'reference_type':
      case 'pointer_type':
      case 'generic_type':
        t = t.childForFieldName('type');
        break;
      case 'scoped_type_identifier':
        t = t.childForFieldName('name');
        break;
      case 'dynamic_type':
      case 'abstract_type':
        t = t.childForFieldName('trait');
        break;
      case 'tuple_type':
      case 'unit_type':
        return 'tuple';
      case 'array_type':
        return 'array';
      case 'function_type':
        return 'fn';
      default:
        return t.namedChildren.length === 0 ? compact(t.text) : 'type';
    }
  }
  return undefined;
}

/** The impl or trait whose declaration list directly contains the item, if any. */
function container(item: Node): Node | undefined {
  const list = item.parent;
  if (list?.type !== 'declaration_list') return undefined;
  const owner = list.parent;
  return owner && (owner.type === 'impl_item' || owner.type === 'trait_item') ? owner : undefined;
}

function classify(node: Node): RegionCandidate | undefined {
  if (node.type !== 'function_item') return undefined;
  const name = node.childForFieldName('name')?.text;
  if (!name || !node.childForFieldName('body') || isTestCode(node)) return undefined;
  const owner = container(node);
  const attributes = leadingAttributes(node);
  const candidate: RegionCandidate = {
    name,
    kind: owner ? 'method' : 'function',
    spanStart: attributes[0] ?? node,
    spanEnd: node,
    locStart: node,
  };
  if (owner?.type === 'impl_item') {
    const trait = owner.childForFieldName('trait');
    const type = owner.childForFieldName('type');
    candidate.signature = `${trait ? `${compact(trait.text)} for ` : ''}${compact(type?.text ?? '')}`;
  }
  return candidate;
}

function scopeName(node: Node): string | undefined {
  switch (node.type) {
    case 'impl_item':
      return baseTypeName(node.childForFieldName('type'));
    case 'trait_item':
    case 'mod_item':
    case 'function_item':
      return node.childForFieldName('name')?.text;
    default:
      return undefined;
  }
}

export const rustSyntax: RegionSyntax = { classify, scopeName };
