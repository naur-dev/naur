// Region rules for Java (spec section 7).
//
// Regions: methods with a body (method), constructors and compact record constructors
// (constructor). This includes methods of nested, enum, record and anonymous classes and
// interface `default` methods. Annotations belong to the span but not to the size.
// Not regions: abstract and interface methods without a body, lambdas, initializer blocks.
// Overloads get a signature from their parameter types (and type-parameter count), so they
// keep their IDs when reordered.
import type { Node, RegionCandidate, RegionSyntax } from '@naur/core';

const ANNOTATIONS = new Set(['annotation', 'marker_annotation']);
const TYPES = new Set([
  'class_declaration',
  'interface_declaration',
  'enum_declaration',
  'record_declaration',
  'annotation_type_declaration',
]);

const compact = (text: string) => text.replace(/\s+/g, '');

const COMMENTS = new Set(['line_comment', 'block_comment']);

/** First node after the leading annotations and comments (where the size count starts). */
function afterAnnotations(declaration: Node): Node {
  const first = declaration.namedChildren[0];
  if (first?.type !== 'modifiers') return declaration;
  const keyword = first.children.find(
    (c) => c !== null && !ANNOTATIONS.has(c.type) && !COMMENTS.has(c.type),
  );
  if (keyword) return keyword;
  let next = first.nextNamedSibling;
  while (next && COMMENTS.has(next.type)) next = next.nextNamedSibling;
  return next ?? declaration;
}

/** A parameter's type, with C-style dimensions after the name: `int a[]` -> `int[]`. */
function parameterType(parameter: Node): string {
  const type = compact(parameter.childForFieldName('type')?.text ?? '');
  const dimensions = parameter.namedChildren
    .filter((c): c is Node => c?.type === 'dimensions')
    .map((d) => compact(d.text))
    .join('');
  return `${type}${dimensions}`;
}

/**
 * `(int,List<T>,String...)`, prefixed with the type parameters and their bounds for generic
 * methods (`<TextendsComparable<T>>`), and with `new` for constructors, so a constructor and a
 * method named like the class never share a signature.
 */
function signatureOf(declaration: Node): string {
  const parameters = declaration.childForFieldName('parameters');
  const types: string[] = [];
  for (const p of parameters?.namedChildren ?? []) {
    if (p?.type === 'formal_parameter') types.push(parameterType(p));
    if (p?.type === 'spread_parameter') {
      const type = p.namedChildren.find(
        (c) => c !== null && c.type !== 'modifiers' && c.type !== 'variable_declarator',
      );
      types.push(`${compact(type?.text ?? '')}...`);
    }
  }
  const typeParameters = declaration.namedChildren.find((c) => c?.type === 'type_parameters');
  const generic = typeParameters ? compact(typeParameters.text) : '';
  const isConstructor = declaration.type === 'constructor_declaration';
  return `${isConstructor ? 'new' : ''}${generic}(${types.join(',')})`;
}

function classify(node: Node): RegionCandidate | undefined {
  const isMethod = node.type === 'method_declaration';
  const isConstructor =
    node.type === 'constructor_declaration' || node.type === 'compact_constructor_declaration';
  if (!isMethod && !isConstructor) return undefined;
  const name = node.childForFieldName('name')?.text;
  if (!name || !node.childForFieldName('body')) return undefined;
  return {
    name,
    kind: isMethod ? 'method' : 'constructor',
    spanStart: node,
    spanEnd: node,
    locStart: afterAnnotations(node),
    signature: node.type === 'compact_constructor_declaration' ? 'new(compact)' : signatureOf(node),
  };
}

const NAMED_SCOPES = new Set([
  'method_declaration',
  'constructor_declaration',
  'compact_constructor_declaration',
  // Enum constants with a body and variables holding an anonymous class name its methods:
  // `PLUS { int apply() }` -> Op.PLUS.apply, `Runnable r = new Runnable() { run }` -> A.r.run.
  'enum_constant',
  'variable_declarator',
]);

function scopeName(node: Node): string | undefined {
  if (TYPES.has(node.type) || NAMED_SCOPES.has(node.type)) {
    return node.childForFieldName('name')?.text;
  }
  return undefined;
}

export const javaSyntax: RegionSyntax = { classify, scopeName };
