// Region rules for JavaScript and TypeScript (spec section 7). TypeScript is a superset, so
// @naur/lang-ts reuses these rules with its own grammar and query.
//
// Regions:
//   function and generator declarations                      -> function
//   class and object-literal methods                          -> method ("constructor" -> constructor)
//   arrow / function expressions that are the value of
//     a variable declarator                                   -> function
//     a class field                                           -> method
//     an object-literal key                                   -> method
//     an assignment such as `exports.x = function () {}`      -> function (named by the left side)
//     `export default`                                        -> function named "default"
// Not regions: anonymous callbacks and IIFEs, overload signatures and abstract methods
// (no body), and anything under 3 non-blank lines (checked by the core extractor).
import type { Node, RegionCandidate, RegionSyntax } from '@naur/core';

const FUNCTION_DECLARATIONS = new Set(['function_declaration', 'generator_function_declaration']);
const FUNCTION_EXPRESSIONS = new Set([
  'arrow_function',
  'function_expression',
  'function',
  'generator_function',
]);
const CLASS_FIELDS = new Set(['public_field_definition', 'field_definition']);
const CLASSES = new Set(['class_declaration', 'abstract_class_declaration', 'class']);
const NAMESPACES = new Set(['internal_module', 'module']);

/** Text of a property or identifier name, without quotes around string keys. */
function nameText(node: Node | null): string | undefined {
  if (!node) return undefined;
  if (node.type === 'string') return node.text.slice(1, -1);
  return node.text;
}

function fieldName(field: Node): string | undefined {
  return nameText(field.childForFieldName('name') ?? field.childForFieldName('property'));
}

/** The declaration statement when it declares exactly one variable, else the declarator. */
function declarationSpan(declarator: Node): Node {
  const declaration = declarator.parent;
  if (
    declaration &&
    (declaration.type === 'lexical_declaration' || declaration.type === 'variable_declaration') &&
    declaration.namedChildren.filter((c) => c?.type === 'variable_declarator').length === 1
  ) {
    return declaration;
  }
  return declarator;
}

/**
 * Decorators written directly before a class member start the member's span. Comments
 * between decorators and the member are skipped; comments alone never extend the span.
 */
function withLeadingDecorators(member: Node): Node {
  let start = member;
  for (
    let prev = member.previousNamedSibling;
    prev && (prev.type === 'decorator' || prev.type === 'comment');
    prev = prev.previousNamedSibling
  ) {
    if (prev.type === 'decorator') start = prev;
  }
  return start;
}

/** Expressions that wrap a value without changing what it is (`x satisfies T`, `x as T`, `(x)`). */
const WRAPPERS = new Set([
  'satisfies_expression',
  'as_expression',
  'parenthesized_expression',
  'non_null_expression',
  'type_assertion',
]);

/** The outermost wrapper around a value, so that `const a = { … } satisfies T` names the object. */
function unwrapped(node: Node): Node {
  let outer = node;
  while (outer.parent && WRAPPERS.has(outer.parent.type)) outer = outer.parent;
  return outer;
}

/** Name and kind for a function expression, from what it is assigned to. */
function classifyExpression(expression: Node): RegionCandidate | undefined {
  const node = unwrapped(expression);
  const parent = node.parent;
  if (!parent) return undefined;
  const is = (field: string) => parent.childForFieldName(field)?.id === node.id;

  if (parent.type === 'variable_declarator' && is('value')) {
    const name = parent.childForFieldName('name');
    if (name?.type !== 'identifier') return undefined;
    return { name: name.text, kind: 'function', spanStart: declarationSpan(parent), spanEnd: node };
  }
  if (CLASS_FIELDS.has(parent.type) && is('value')) {
    const name = fieldName(parent);
    if (!name) return undefined;
    return {
      name,
      kind: 'method',
      spanStart: withLeadingDecorators(parent),
      spanEnd: parent,
      locStart: parent,
    };
  }
  if (parent.type === 'pair' && is('value')) {
    const name = nameText(parent.childForFieldName('key'));
    if (!name) return undefined;
    return { name, kind: 'method', spanStart: parent, spanEnd: parent };
  }
  if (parent.type === 'assignment_expression' && is('right')) {
    const left = parent.childForFieldName('left');
    if (!left || (left.type !== 'identifier' && left.type !== 'member_expression'))
      return undefined;
    const statement = parent.parent?.type === 'expression_statement' ? parent.parent : parent;
    return { name: left.text, kind: 'function', spanStart: statement, spanEnd: statement };
  }
  if (parent.type === 'export_statement' && parent.text.startsWith('export default')) {
    return { name: 'default', kind: 'function', spanStart: parent, spanEnd: parent };
  }
  return undefined;
}

function classify(node: Node): RegionCandidate | undefined {
  if (FUNCTION_DECLARATIONS.has(node.type)) {
    const name = node.childForFieldName('name');
    // `export default function () {}` parses as a nameless declaration in some grammars.
    const named = name?.text ?? (node.parent?.type === 'export_statement' ? 'default' : undefined);
    if (!named) return undefined;
    return { name: named, kind: 'function', spanStart: node, spanEnd: node };
  }
  if (node.type === 'method_definition') {
    if (!node.childForFieldName('body')) return undefined;
    const name = nameText(node.childForFieldName('name'));
    if (!name) return undefined;
    const inClass = node.parent?.type === 'class_body';
    const kind = inClass && name === 'constructor' ? 'constructor' : 'method';
    const spanStart = inClass ? withLeadingDecorators(node) : node;
    return { name, kind, spanStart, spanEnd: node, locStart: node };
  }
  if (FUNCTION_EXPRESSIONS.has(node.type)) return classifyExpression(node);
  return undefined;
}

/** Name of a class, from its own name or from what it is assigned to. */
function className(node: Node): string | undefined {
  const own = node.childForFieldName('name');
  if (own) return own.text;
  const parent = node.parent;
  if (parent?.type === 'variable_declarator') return parent.childForFieldName('name')?.text;
  if (parent?.type === 'export_statement') return 'default';
  // A class used as a value: `{ Inner: class { … } }` or `Inner = class { … }` in a class body.
  if (parent?.type === 'pair') return nameText(parent.childForFieldName('key'));
  if (parent && CLASS_FIELDS.has(parent.type)) return fieldName(parent);
  return undefined;
}

/** Name of an object literal, from the variable, key or assignment that holds it. */
function objectName(object: Node): string | undefined {
  const node = unwrapped(object);
  const parent = node.parent;
  if (!parent) return undefined;
  const is = (field: string) => parent.childForFieldName(field)?.id === node.id;
  if (parent.type === 'variable_declarator' && is('value')) {
    const name = parent.childForFieldName('name');
    return name?.type === 'identifier' ? name.text : undefined;
  }
  if (parent.type === 'pair' && is('value')) return nameText(parent.childForFieldName('key'));
  if (parent.type === 'export_statement') return 'default';
  if (parent.type === 'assignment_expression' && is('right')) {
    const left = parent.childForFieldName('left');
    return left && (left.type === 'identifier' || left.type === 'member_expression')
      ? left.text
      : undefined;
  }
  return undefined;
}

function scopeName(node: Node): string | undefined {
  if (CLASSES.has(node.type)) return className(node);
  if (NAMESPACES.has(node.type)) return nameText(node.childForFieldName('name'));
  if (node.type === 'object') return objectName(node);
  if (
    FUNCTION_DECLARATIONS.has(node.type) ||
    FUNCTION_EXPRESSIONS.has(node.type) ||
    node.type === 'method_definition'
  ) {
    return classify(node)?.name;
  }
  return undefined;
}

/** Region rules shared by JavaScript and TypeScript. */
export const jsFamilySyntax: RegionSyntax = { classify, scopeName };
