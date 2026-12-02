import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  COMMON_OPERATORS,
  grammarSourcesFromManifest,
  type LanguagePlugin,
  mutatorsFor,
  RegionExtractor,
} from '@naur/core';
import { pythonSyntax } from './syntax.ts';
import { detectPythonTestCommand } from './test-command.ts';

/** The package root: grammar/ and queries/ sit next to src/ and dist/. */
const packageRoot = new URL('../', import.meta.url);

/** Test files for Python (spec section 7). */
export const PYTHON_TEST_FILE_GLOBS = ['**/test_*.py', '**/*_test.py', '**/tests/**'];

const GRAMMAR = 'tree-sitter-python.wasm';
let plugin: LanguagePlugin | undefined;

/** The Python language plugin. Reads its query files on first use. */
export function pythonPlugin(): LanguagePlugin {
  plugin ??= {
    id: 'python',
    extensions: ['.py'],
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
    mutators: mutatorsFor(COMMON_OPERATORS),
    testFileGlobs: PYTHON_TEST_FILE_GLOBS,
    syntax: pythonSyntax,
    detectTestCommand: detectPythonTestCommand,
  };
  return plugin;
}

/** A region extractor for Python files, with its grammar checksum-verified. */
export async function createPythonExtractor(): Promise<RegionExtractor> {
  const grammarDir = new URL('grammar/', packageRoot);
  const manifest: unknown = JSON.parse(
    await readFile(new URL('manifest.json', grammarDir), 'utf8'),
  );
  const read = async (file: string) => new Uint8Array(await readFile(new URL(file, grammarDir)));
  return RegionExtractor.create(pythonPlugin(), grammarSourcesFromManifest(manifest, read));
}
