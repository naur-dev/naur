; Mutation targets (spec section 10.1). Each capture name is an operator class; the engine in
; @naur/drills turns captures into mutants and skips logging calls, strings, comments and
; assertions.
(binary_expression operator: ["<" "<=" ">" ">="] @relational)
(binary_expression operator: ["==" "!="] @equality)
(binary_expression operator: ["&&" "||"] @connector)
(binary_expression operator: ["+" "-" "*" "/"] @arithmetic)
(prefix_unary_expression "!" (_) @negation.operand) @negation
(integer_literal) @literal
(boolean_literal) @literal
(return_statement (_) @return)
(expression_statement (invocation_expression function: (_) @call.callee)) @call
(invocation_expression arguments: (argument_list) @arguments)
(if_statement condition: (_) @condition)
(element_access_expression subscript: (bracketed_argument_list (argument (_) @bound)))
(for_statement condition: (binary_expression operator: ["<" "<=" ">" ">="] right: (_) @bound))
