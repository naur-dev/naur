; Mutation targets (spec section 10.1). Each capture name is an operator class; the engine in
; @naur/drills turns captures into mutants and skips logging calls, strings, comments and
; assertions.
(binary_expression operator: ["<" "<=" ">" ">="] @relational)
(binary_expression operator: ["==" "!="] @equality)
(binary_expression operator: ["&&" "||"] @connector)
(binary_expression operator: ["+" "-" "*" "/"] @arithmetic)
(unary_expression operator: "!" operand: (_) @negation.operand) @negation
(int_literal) @literal
[(true) (false)] @literal
(return_statement (expression_list . (_) @return .))
(expression_statement (call_expression function: (_) @call.callee)) @call
(call_expression arguments: (argument_list) @arguments)
(if_statement condition: (_) @condition)
(index_expression index: (_) @bound)
(for_clause condition: (binary_expression operator: ["<" "<=" ">" ">="] right: (_) @bound))
((binary_expression left: (identifier) @_err operator: ["!=" "=="] @check right: (nil))
  (#match? @_err "^err"))
