export { createRustExtractor, RUST_TEST_FILE_GLOBS, rustPlugin } from './plugin.ts';
export { rustSyntax } from './syntax.ts';
export { detectRustTestCommand } from './test-command.ts';

/** npm name of this package. */
export const packageName = '@naur/lang-rust';
