// Region rules for C# (spec section 7).
//
// Regions: methods with a body or expression body (method), constructors (constructor), and
// local functions (function). Classes, structs, records, interfaces and namespaces (block and
// file-scoped) qualify names. Attributes belong to the span but not to the size.
// Not regions (spec section 7 lists only the three node types above): properties and their
// accessors, operators, destructors, and interface members without a body.
// Overloads get a signature from their parameter types and modifiers (`ref`, `out`, `params`),
// plus `static` for static constructors, so they keep their IDs when reordered.
import type { Node, RegionCandidate, RegionSyntax } from '@naur/core';

const TYPES = new Set([
  'class_declaration',
  'struct_declaration',
  'record_declaration',
  'record_struct_declaration',
  'interface_declaration',
]);

const compact = (text: string) => text.replace(/\s+/g, '');

function hasBody(declaration: Node): boolean {
  return (
    declaration.childForFieldName('body') !== null ||
    declaration.namedChildren.some(
      (c) => c?.type === 'block' || c?.type === 'arrow_expression_clause',
    )
  );
}

/** First child after leading attribute lists and comments (where the size count starts). */
function afterAttributes(declaration: Node): Node {
  return (
    declaration.children.find(
      (c) => c !== null && c.type !== 'attribute_list' && c.type !== 'comment',
    ) ?? declaration
  );
}

/** One parameter without its name, default value or attributes: `ref int`, `params T[]`. */
function parameterType(parameter: Node): string {
  const name = parameter.childForFieldName('name');
  return parameter.children
    .filter(
      (c): c is Node =>
        c !== null &&
        c.id !== name?.id &&
        c.type !== 'attribute_list' &&
        c.type !== 'comment' &&
        c.type !== 'equals_value_clause' &&
        c.type !== '=',
    )
    .map((c) => compact(c.text))
    .join(' ');
}

function signatureOf(declaration: Node): string {
  const list = declaration.childForFieldName('parameters');
  const types = (list?.namedChildren ?? [])
    .filter((c): c is Node => c?.type === 'parameter')
    .map(parameterType);
  const typeParameters = declaration.childForFieldName('type_parameters');
  const generic = typeParameters ? `<${typeParameters.namedChildren.length}>` : '';
  const isStatic =
    declaration.type === 'constructor_declaration' &&
    declaration.children.some((c) => c?.type === 'modifier' && c.text === 'static');
  // Explicit interface implementations (`void IFoo.Bar()`) are told apart by the interface.
  const explicit = declaration.namedChildren.find(
    (c) => c?.type === 'explicit_interface_specifier',
  );
  const owner = explicit ? compact(explicit.text) : '';
  return `${owner}${isStatic ? 'static' : ''}${generic}(${types.join(',')})`;
}

function classify(node: Node): RegionCandidate | undefined {
  const kind =
    node.type === 'method_declaration'
      ? 'method'
      : node.type === 'constructor_declaration'
        ? 'constructor'
        : node.type === 'local_function_statement'
          ? 'function'
          : undefined;
  if (!kind) return undefined;
  const name = node.childForFieldName('name')?.text;
  if (!name || !hasBody(node)) return undefined;
  return {
    name,
    kind,
    spanStart: node,
    spanEnd: node,
    locStart: afterAttributes(node),
    ...(kind === 'function' ? {} : { signature: signatureOf(node) }),
  };
}

function scopeName(node: Node): string | undefined {
  if (TYPES.has(node.type) || node.type === 'namespace_declaration') {
    return node.childForFieldName('name')?.text.replace(/\s+/g, '');
  }
  if (node.type === 'compilation_unit') {
    // `namespace X;` is a sibling of the types it covers, so it is found from the file root.
    const fileScoped = node.namedChildren.find(
      (c) => c?.type === 'file_scoped_namespace_declaration',
    );
    return fileScoped?.childForFieldName('name')?.text.replace(/\s+/g, '');
  }
  if (
    node.type === 'method_declaration' ||
    node.type === 'constructor_declaration' ||
    node.type === 'local_function_statement'
  ) {
    return node.childForFieldName('name')?.text;
  }
  return undefined;
}

export const csharpSyntax: RegionSyntax = { classify, scopeName };
