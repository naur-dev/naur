; Mutation targets (spec section 10.1). Each capture name is an operator class; the engine in
; @naur/drills turns captures into mutants and skips logging calls, strings, comments and
; assertions.
(comparison_operator operators: ["<" "<=" ">" ">="] @relational)
(comparison_operator operators: ["==" "!=" "is" "is not"] @equality)
(boolean_operator operator: ["and" "or"] @connector)
(binary_operator operator: ["+" "-" "*" "/"] @arithmetic)
(not_operator argument: (_) @negation.operand) @negation
(integer) @literal
[(true) (false)] @literal
(return_statement (_) @return)
(expression_statement (call function: (_) @call.callee)) @call
(call arguments: (argument_list) @arguments)
(if_statement condition: (_) @condition)
(elif_clause condition: (_) @condition)
(subscript subscript: (_) @bound)
((call function: (identifier) @_range arguments: (argument_list (_) @bound .))
  (#eq? @_range "range"))
