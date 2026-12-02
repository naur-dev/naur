; Literal assertions, for predict-output drills (spec section 10.2): @assert.call is the call
; under test, @assert.expected the literal it is compared with.
((call_expression
   function: (member_expression
     object: (call_expression
       function: (identifier) @_expect
       arguments: (arguments . (call_expression) @assert.call .))
     property: (property_identifier) @_matcher)
   arguments: (arguments . (_) @assert.expected .))
 (#eq? @_expect "expect")
 (#match? @_matcher "^(toBe|toEqual|toStrictEqual)$"))
((call_expression
   function: (member_expression object: (identifier) @_assert property: (property_identifier) @_method)
   arguments: (arguments . (call_expression) @assert.call . (_) @assert.expected))
 (#eq? @_assert "assert")
 (#match? @_method "^(equal|strictEqual|deepEqual|deepStrictEqual)$"))
