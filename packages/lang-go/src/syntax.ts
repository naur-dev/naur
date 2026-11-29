// Region rules for Go (spec section 7).
//
// Regions: `func` declarations (function) and methods (method). A method is named by its
// receiver's base type: `func (s *Server) Handle()` and `func (l *List[T]) Push()` give
// `Server.Handle` and `List.Push`. Go has no overloads; repeated `func init()` get ordinals.
// Not regions: function literals (`func() { … }`), interface method specs, and one-liners.
import type { Node, RegionCandidate, RegionSyntax } from '@naur/core';

/** Base type name of a method receiver: `(s *Server)` -> Server, `(l List[T])` -> List. */
function receiverType(method: Node): string | undefined {
  const receiver = method.childForFieldName('receiver');
  const parameter = receiver?.namedChildren.find((c) => c?.type === 'parameter_declaration');
  let type = parameter?.childForFieldName('type') ?? null;
  while (type && (type.type === 'pointer_type' || type.type === 'parenthesized_type')) {
    type = type.namedChildren.find((c) => c !== null) ?? null;
  }
  if (type?.type === 'generic_type') type = type.childForFieldName('type');
  return type?.text.split('.').pop();
}

function classify(node: Node): RegionCandidate | undefined {
  if (node.type !== 'function_declaration' && node.type !== 'method_declaration') return undefined;
  const name = node.childForFieldName('name')?.text;
  if (!name || !node.childForFieldName('body')) return undefined;
  if (node.type === 'function_declaration') {
    return { name, kind: 'function', spanStart: node, spanEnd: node };
  }
  const receiver = receiverType(node);
  return {
    name,
    kind: 'method',
    spanStart: node,
    spanEnd: node,
    ...(receiver ? { prefix: [receiver] } : {}),
  };
}

/** Go functions do not nest (only function literals do), so there are no enclosing scopes. */
function scopeName(): string | undefined {
  return undefined;
}

export const goSyntax: RegionSyntax = { classify, scopeName };
