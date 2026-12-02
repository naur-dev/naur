; Mutation targets (spec section 10.1). Each capture name is an operator class; the engine in
; @naur/drills turns captures into mutants and skips logging macros, strings, comments and
; assertions.
(binary_expression operator: ["<" "<=" ">" ">="] @relational)
(binary_expression operator: ["==" "!="] @equality)
(binary_expression operator: ["&&" "||"] @connector)
(binary_expression operator: ["+" "-" "*" "/"] @arithmetic)
(unary_expression "!" (_) @negation.operand) @negation
(integer_literal) @literal
(boolean_literal) @literal
(return_expression (_) @return)
(expression_statement (call_expression function: (_) @call.callee)) @call
(call_expression arguments: (arguments) @arguments)
(if_expression condition: (_) @condition)
(index_expression (_) (_) @bound)
(range_expression (_) (_) @bound .)
(try_expression (_) @try.operand) @try
