; Parameters and locals (spec section 10.3): a call to one of these names never reaches a
; function of the same name. @local is the bound name.
(parameter name: (identifier) @local)
(local_declaration_statement (variable_declaration (variable_declarator name: (identifier) @local)))
