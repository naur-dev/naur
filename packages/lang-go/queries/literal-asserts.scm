; Literal assertions, for predict-output drills (spec section 10.2): @assert.call is the call
; under test, @assert.expected the literal it is compared with.
((if_statement
   initializer: (short_var_declaration
     left: (expression_list . (identifier) @_got .)
     right: (expression_list . (call_expression) @assert.call .))
   condition: (binary_expression left: (identifier) @_compared operator: "!=" right: (_) @assert.expected))
 (#eq? @_got @_compared))
((call_expression
   function: (selector_expression operand: (identifier) @_assert field: (field_identifier) @_method)
   arguments: (argument_list . (_) . (_) @assert.expected . (call_expression) @assert.call .))
 (#eq? @_assert "assert")
 (#eq? @_method "Equal"))
