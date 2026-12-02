; Literal assertions, for predict-output drills (spec section 10.2). A macro keeps its
; arguments as tokens: @assert.tokens is assert_eq!'s token tree, read as text by naur's core.
((macro_invocation macro: (identifier) @_macro (token_tree) @assert.tokens)
 (#eq? @_macro "assert_eq"))
