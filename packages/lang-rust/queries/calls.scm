; Calls, for the call graph (spec section 10.3). @callee is the called expression.
(call_expression function: (_) @callee) @call
(macro_invocation macro: (_) @callee) @call
; Inside a macro's arguments (assert_eq!(clamp(1, 2, 3), 1)) tree-sitter keeps plain tokens:
; a name directly followed by a parenthesised group is a call.
((token_tree (identifier) @callee . (token_tree) @call)
  (#match? @call "^\\("))
