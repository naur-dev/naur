// Region rules for Rust (spec section 7).
//
// Regions: `fn` items. Inside an `impl` block, or a trait's default method, a function is a
// method; Rust has no constructors (`fn new` is a method). Nested functions and functions in
// modules are qualified (`parser.parse.digit`, `api.v1.handler`). Attributes such as
// `#[inline]` belong to the span but not to the size.
// Not regions: trait signatures without a body, closures, and test code: functions with a
// test attribute (`#[test]`, `#[tokio::test]`, …) and everything inside a `#[cfg(test)]` module.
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

function isTestAttribute(attribute: Node): boolean {
  const text = compact(attribute.text);
  return /^#\[(?:\w+::)*test\b/.test(text) || text === '#[cfg(test)]';
}

/** True for test functions and anything inside a `#[cfg(test)]` module. */
function isTestCode(fn: Node): boolean {
  if (leadingAttributes(fn).some(isTestAttribute)) return true;
  for (let p = fn.parent; p; p = p.parent) {
    if (
      p.type === 'mod_item' &&
      leadingAttributes(p).some((a) => compact(a.text) === '#[cfg(test)]')
    ) {
      return true;
    }
  }
  return false;
}

/** The base name of a type: `Cart<T>` -> Cart, `&mut fmt::Formatter` -> Formatter. */
function baseTypeName(type: Node | null): string | undefined {
  if (!type) return undefined;
  const text = type.text.replace(/<[\s\S]*$/, '').replace(/^[&\s]*(?:mut\s+)?/, '');
  return text.split('::').pop()?.trim() || undefined;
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
