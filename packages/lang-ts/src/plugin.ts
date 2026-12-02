import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  COMMON_OPERATORS,
  grammarSourcesFromManifest,
  type LanguagePlugin,
  mutatorsFor,
  RegionExtractor,
} from '@naur/core';
import { detectJsTestCommand, JS_TEST_FILE_GLOBS, jsFamilySyntax } from '@naur/lang-js';

/** The package root: grammar/ and queries/ sit next to src/ and dist/. */
const packageRoot = new URL('../', import.meta.url);

const TYPESCRIPT = 'tree-sitter-typescript.wasm';
const TSX = 'tree-sitter-tsx.wasm';
let plugin: LanguagePlugin | undefined;

/** The TypeScript language plugin (.ts, .mts, .cts with the TypeScript grammar; .tsx with TSX). */
export function typescriptPlugin(): LanguagePlugin {
  plugin ??= {
    id: 'ts',
    extensions: ['.ts', '.tsx', '.mts', '.cts'],
    grammarWasm: TYPESCRIPT,
    grammarFor: (file) => (file.toLowerCase().endsWith('.tsx') ? TSX : TYPESCRIPT),
    regionQuery: readFileSync(new URL('queries/regions.scm', packageRoot), 'utf8'),
    callQuery: readFileSync(new URL('queries/calls.scm', packageRoot), 'utf8'),
    mutationQuery: readFileSync(new URL('queries/mutations.scm', packageRoot), 'utf8'),
    importQuery: readFileSync(new URL('queries/imports.scm', packageRoot), 'utf8'),
    scopeQuery: readFileSync(new URL('queries/scope.scm', packageRoot), 'utf8'),
    literalAssertQueries: [
      readFileSync(new URL('queries/literal-asserts.scm', packageRoot), 'utf8'),
    ],
    mutators: mutatorsFor(COMMON_OPERATORS),
    testFileGlobs: JS_TEST_FILE_GLOBS,
    syntax: jsFamilySyntax,
    detectTestCommand: detectJsTestCommand,
  };
  return plugin;
}

/** A region extractor for TypeScript and TSX files, with both grammars checksum-verified. */
export async function createTypeScriptExtractor(): Promise<RegionExtractor> {
  const grammarDir = new URL('grammar/', packageRoot);
  const manifest: unknown = JSON.parse(
    await readFile(new URL('manifest.json', grammarDir), 'utf8'),
  );
  const read = async (file: string) => new Uint8Array(await readFile(new URL(file, grammarDir)));
  return RegionExtractor.create(typescriptPlugin(), grammarSourcesFromManifest(manifest, read));
}
