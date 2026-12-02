; Imports, for resolving calls (spec section 10.3). @import is a whole import statement;
; naur's core reads its text (packages/core/src/imports.ts).
(use_declaration) @import
; mod util; declares a module the file can call through (util::f()).
(mod_item !body) @import
