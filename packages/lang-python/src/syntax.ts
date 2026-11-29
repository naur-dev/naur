// Region rules for Python (spec section 7).
//
// Regions: `def` and `async def`. Inside a class body (also under `if`, `try` or `with`
// in the class body) a function is a method, and `__init__` is the constructor.
// Decorators belong to the region's span but are not counted in its size.
// Not regions: lambdas, and stubs whose body is only `...` (with an optional docstring),
// such as `@overload` signatures and Protocol members, the Python analogue of TypeScript
// overload signatures.
import type { Node, RegionCandidate, RegionSyntax } from '@naur/core';

/** The node that holds a definition in its parent block: the decorated_definition if any. */
function outerDefinition(node: Node): Node {
  return node.parent?.type === 'decorated_definition' ? node.parent : node;
}

/** Statements that do not start a new scope between a definition and its class. */
const TRANSPARENT = new Set([
  'block',
  'if_statement',
  'elif_clause',
  'else_clause',
  'try_statement',
  'except_clause',
  'except_group_clause',
  'finally_clause',
  'with_statement',
]);

/** True if the definition sits in a class body, possibly under if/try/with. */
function isInClass(definition: Node): boolean {
  let p = definition.parent;
  while (p && TRANSPARENT.has(p.type)) p = p.parent;
  return p?.type === 'class_definition';
}

/** True if a function body is only `...`, optionally after a docstring. */
function isStub(fn: Node): boolean {
  const body = fn.childForFieldName('body');
  if (!body) return true;
  const statements = body.namedChildren.filter(
    (c): c is Node => c !== null && c.type !== 'comment',
  );
  let sawEllipsis = false;
  for (const statement of statements) {
    const expression =
      statement.type === 'expression_statement' ? statement.namedChildren[0] : null;
    if (expression?.type === 'ellipsis') sawEllipsis = true;
    else if (expression?.type !== 'string') return false;
  }
  return sawEllipsis;
}

function classify(node: Node): RegionCandidate | undefined {
  if (node.type !== 'function_definition') return undefined;
  const name = node.childForFieldName('name')?.text;
  if (!name || isStub(node)) return undefined;
  const outer = outerDefinition(node);
  const inClass = isInClass(outer);
  const kind = !inClass ? 'function' : name === '__init__' ? 'constructor' : 'method';
  return { name, kind, spanStart: outer, spanEnd: node, locStart: node };
}

function scopeName(node: Node): string | undefined {
  if (node.type === 'class_definition') return node.childForFieldName('name')?.text;
  if (node.type === 'function_definition') return node.childForFieldName('name')?.text;
  return undefined;
}

export const pythonSyntax: RegionSyntax = { classify, scopeName };
