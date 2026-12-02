; Parameters and locals (spec section 10.3): a call to one of these names never reaches a
; function of the same name. @local is the bound name.
(parameter_declaration name: (identifier) @local)
(short_var_declaration left: (expression_list (identifier) @local))
(var_spec name: (identifier) @local)
