; Parameters and locals (spec section 10.3): a call to one of these names never reaches a
; function of the same name. @local is the bound name.
(formal_parameters (identifier) @local)
(formal_parameters (assignment_pattern left: (identifier) @local))
(variable_declarator name: (identifier) @local)
(arrow_function parameter: (identifier) @local)
