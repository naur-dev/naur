import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  COMMON_OPERATORS,
  grammarSourcesFromManifest,
  type LanguagePlugin,
  mutatorsFor,
  RegionExtractor,
} from '@naur/core';
import { csharpSyntax } from './syntax.ts';
import { detectCsharpTestCommand } from './test-command.ts';

/** The package root: grammar/ and queries/ sit next to src/ and dist/. */
const packageRoot = new URL('../', import.meta.url);

/** Test files for C# (spec section 7). *Tests.cs files and *.Tests projects. */
export const CSHARP_TEST_FILE_GLOBS = ['**/*Tests.cs', '**/*.Tests/**'];

const GRAMMAR = 'tree-sitter-c_sharp.wasm';
let plugin: LanguagePlugin | undefined;

/** The C# language plugin. Reads its query files on first use. */
export function csharpPlugin(): LanguagePlugin {
  plugin ??= {
    id: 'csharp',
    extensions: ['.cs'],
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
    testFileGlobs: CSHARP_TEST_FILE_GLOBS,
    syntax: csharpSyntax,
    detectTestCommand: detectCsharpTestCommand,
  };
  return plugin;
}

/** A region extractor for C# files, with its grammar checksum-verified. */
export async function createCSharpExtractor(): Promise<RegionExtractor> {
  const grammarDir = new URL('grammar/', packageRoot);
  const manifest: unknown = JSON.parse(
    await readFile(new URL('manifest.json', grammarDir), 'utf8'),
  );
  const read = async (file: string) => new Uint8Array(await readFile(new URL(file, grammarDir)));
  return RegionExtractor.create(csharpPlugin(), grammarSourcesFromManifest(manifest, read));
}
