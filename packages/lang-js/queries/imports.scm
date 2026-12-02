; Imports, for resolving calls (spec section 10.3). @import is a whole import statement;
; naur's core reads its text (packages/core/src/imports.ts).
(import_statement) @import
((lexical_declaration (variable_declarator value: (call_expression function: (identifier) @_require))) @import
  (#eq? @_require "require"))
((variable_declaration (variable_declarator value: (call_expression function: (identifier) @_require))) @import
  (#eq? @_require "require"))
