; Mutation targets (spec section 10.1). Each capture name is an operator class; the engine in
; @naur/drills turns captures into mutants and skips logging calls, strings, comments and
; assertions.
(binary_expression operator: ["<" "<=" ">" ">="] @relational)
(binary_expression operator: ["==" "!="] @equality)
(binary_expression operator: ["&&" "||"] @connector)
(binary_expression operator: ["+" "-" "*" "/"] @arithmetic)
(unary_expression operator: "!" operand: (_) @negation.operand) @negation
(decimal_integer_literal) @literal
[(true) (false)] @literal
(return_statement (_) @return)
(expression_statement (method_invocation name: (_) @call.callee)) @call
(method_invocation arguments: (argument_list) @arguments)
(if_statement condition: (parenthesized_expression (_) @condition))
(array_access index: (_) @bound)
(for_statement condition: (binary_expression operator: ["<" "<=" ">" ">="] right: (_) @bound))
