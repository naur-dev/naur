; Calls, for the call graph (spec section 10.3). @callee is the called expression.
(call_expression function: (_) @callee) @call
; A macro is not a function: captured apart, so calls never resolve to one.
(macro_invocation macro: (_) @macro)
; Inside a macro's arguments (assert_eq!(clamp(1, 2, 3), 1)) tree-sitter keeps plain tokens:
; the whole argument text is read for calls (callsInMacroArgs).
(macro_invocation (token_tree) @macro.args)
