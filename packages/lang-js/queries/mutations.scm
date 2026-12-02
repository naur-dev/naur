; Mutation targets (spec section 10.1). Each capture name is an operator class; the engine in
; @naur/drills turns captures into mutants and skips logging calls, strings, comments and
; assertions. Also used by TypeScript, whose grammar has the same node names.
(binary_expression operator: ["<" "<=" ">" ">="] @relational)
(binary_expression operator: ["==" "!=" "===" "!=="] @equality)
(binary_expression operator: ["&&" "||"] @connector)
(binary_expression operator: ["+" "-" "*" "/"] @arithmetic)
(unary_expression operator: "!" argument: (_) @negation.operand) @negation
(number) @literal
[(true) (false)] @literal
(return_statement (_) @return)
(expression_statement (call_expression function: (_) @call.callee)) @call
(call_expression arguments: (arguments) @arguments)
(if_statement condition: (parenthesized_expression (_) @condition))
(subscript_expression index: (_) @bound)
(for_statement condition: (binary_expression operator: ["<" "<=" ">" ">="] right: (_) @bound))
