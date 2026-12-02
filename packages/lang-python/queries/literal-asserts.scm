; Literal assertions, for predict-output drills (spec section 10.2): @assert.call is the call
; under test, @assert.expected the literal it is compared with.
(assert_statement (comparison_operator (call) @assert.call operators: "==" (_) @assert.expected))
((call
   function: (attribute attribute: (identifier) @_method)
   arguments: (argument_list . (call) @assert.call . (_) @assert.expected))
 (#eq? @_method "assertEqual"))
