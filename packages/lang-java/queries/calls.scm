; Calls, for the call graph (spec section 10.3). @callee is the called expression. For a method
; invocation it is the whole invocation (Calc.clamp(1, 2, 3)), so the receiver is kept; naur's
; core drops the argument list (splitCallee).
((method_invocation) @callee @call)
(object_creation_expression type: (_) @callee) @call
