; Literal assertions, for predict-output drills (spec section 10.2): @assert.call is the call
; under test, @assert.expected the literal it is compared with (JUnit's expected value first).
((method_invocation
   name: (identifier) @_method
   arguments: (argument_list . (_) @assert.expected . (method_invocation) @assert.call .))
 (#eq? @_method "assertEquals"))
