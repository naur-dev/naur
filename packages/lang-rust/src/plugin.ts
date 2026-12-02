import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  COMMON_OPERATORS,
  grammarSourcesFromManifest,
  type LanguagePlugin,
  mutatorsFor,
  RegionExtractor,
} from '@naur/core';
import { rustSyntax } from './syntax.ts';
import { detectRustTestCommand } from './test-command.ts';

/** The package root: grammar/ and queries/ sit next to src/ and dist/. */
const packageRoot = new URL('../', import.meta.url);

/** Test files for Rust (spec section 7). Integration tests in tests/. Unit tests in `#[cfg(test)]` modules are excluded by the syntax rules. */
export const RUST_TEST_FILE_GLOBS = ['**/tests/**', '**/tests.rs'];

const GRAMMAR = 'tree-sitter-rust.wasm';
let plugin: LanguagePlugin | undefined;

/** The Rust language plugin. Reads its query files on first use. */
export function rustPlugin(): LanguagePlugin {
  plugin ??= {
    id: 'rust',
    extensions: ['.rs'],
    grammarWasm: GRAMMAR,
    grammarFor: () => GRAMMAR,
    regionQuery: readFileSync(new URL('queries/regions.scm', packageRoot), 'utf8'),
    callQuery: readFileSync(new URL('queries/calls.scm', packageRoot), 'utf8'),
    mutationQuery: readFileSync(new URL('queries/mutations.scm', packageRoot), 'utf8'),
    importQuery: readFileSync(new URL('queries/imports.scm', packageRoot), 'utf8'),
    scopeQuery: readFileSync(new URL('queries/scope.scm', packageRoot), 'utf8'),
    literalAssertQueries: [
      readFileSync(new URL('queries/literal-asserts.scm', packageRoot), 'utf8'),
    ],
    mutators: mutatorsFor([...COMMON_OPERATORS, 'check-flip']),
    testFileGlobs: RUST_TEST_FILE_GLOBS,
    syntax: rustSyntax,
    detectTestCommand: detectRustTestCommand,
  };
  return plugin;
}

/** A region extractor for Rust files, with its grammar checksum-verified. */
export async function createRustExtractor(): Promise<RegionExtractor> {
  const grammarDir = new URL('grammar/', packageRoot);
  const manifest: unknown = JSON.parse(
    await readFile(new URL('manifest.json', grammarDir), 'utf8'),
  );
  const read = async (file: string) => new Uint8Array(await readFile(new URL(file, grammarDir)));
  return RegionExtractor.create(rustPlugin(), grammarSourcesFromManifest(manifest, read));
}
