import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  COMMON_OPERATORS,
  grammarSourcesFromManifest,
  type LanguagePlugin,
  mutatorsFor,
  RegionExtractor,
} from '@naur/core';
import { goSyntax } from './syntax.ts';
import { detectGoTestCommand } from './test-command.ts';

/** The package root: grammar/ and queries/ sit next to src/ and dist/. */
const packageRoot = new URL('../', import.meta.url);

/** Test files for Go (spec section 7). Go test files. */
export const GO_TEST_FILE_GLOBS = ['**/*_test.go'];

const GRAMMAR = 'tree-sitter-go.wasm';
let plugin: LanguagePlugin | undefined;

/** The Go language plugin. Reads its query files on first use. */
export function goPlugin(): LanguagePlugin {
  plugin ??= {
    id: 'go',
    extensions: ['.go'],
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
    testFileGlobs: GO_TEST_FILE_GLOBS,
    syntax: goSyntax,
    detectTestCommand: detectGoTestCommand,
  };
  return plugin;
}

/** A region extractor for Go files, with its grammar checksum-verified. */
export async function createGoExtractor(): Promise<RegionExtractor> {
  const grammarDir = new URL('grammar/', packageRoot);
  const manifest: unknown = JSON.parse(
    await readFile(new URL('manifest.json', grammarDir), 'utf8'),
  );
  const read = async (file: string) => new Uint8Array(await readFile(new URL(file, grammarDir)));
  return RegionExtractor.create(goPlugin(), grammarSourcesFromManifest(manifest, read));
}
