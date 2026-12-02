; Literal assertions, for predict-output drills (spec section 10.2): @assert.call is the call
; under test, @assert.expected the literal it is compared with (xunit's expected value first).
((invocation_expression
   function: (member_access_expression expression: (identifier) @_assert name: (identifier) @_method)
   arguments: (argument_list
     . (argument (_) @assert.expected)
     . (argument (invocation_expression) @assert.call) .))
 (#eq? @_assert "Assert")
 (#eq? @_method "Equal"))
