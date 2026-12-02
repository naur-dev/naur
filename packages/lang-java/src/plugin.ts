import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  COMMON_OPERATORS,
  grammarSourcesFromManifest,
  type LanguagePlugin,
  mutatorsFor,
  RegionExtractor,
} from '@naur/core';
import { javaSyntax } from './syntax.ts';
import { detectJavaTestCommand } from './test-command.ts';

/** The package root: grammar/ and queries/ sit next to src/ and dist/. */
const packageRoot = new URL('../', import.meta.url);

/** Test files for Java (spec section 7). Maven/Gradle test sources and *Test.java. */
export const JAVA_TEST_FILE_GLOBS = ['**/src/test/java/**', '**/*Test.java'];

const GRAMMAR = 'tree-sitter-java.wasm';
let plugin: LanguagePlugin | undefined;

/** The Java language plugin. Reads its query files on first use. */
export function javaPlugin(): LanguagePlugin {
  plugin ??= {
    id: 'java',
    extensions: ['.java'],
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
    testFileGlobs: JAVA_TEST_FILE_GLOBS,
    syntax: javaSyntax,
    detectTestCommand: detectJavaTestCommand,
  };
  return plugin;
}

/** A region extractor for Java files, with its grammar checksum-verified. */
export async function createJavaExtractor(): Promise<RegionExtractor> {
  const grammarDir = new URL('grammar/', packageRoot);
  const manifest: unknown = JSON.parse(
    await readFile(new URL('manifest.json', grammarDir), 'utf8'),
  );
  const read = async (file: string) => new Uint8Array(await readFile(new URL(file, grammarDir)));
  return RegionExtractor.create(javaPlugin(), grammarSourcesFromManifest(manifest, read));
}
