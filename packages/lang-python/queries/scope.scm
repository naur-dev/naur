; Parameters and locals (spec section 10.3): a call to one of these names never reaches a
; function of the same name. @local is the bound name.
(parameters (identifier) @local)
(default_parameter name: (identifier) @local)
(typed_parameter (identifier) @local)
(typed_default_parameter name: (identifier) @local)
(assignment left: (identifier) @local)
