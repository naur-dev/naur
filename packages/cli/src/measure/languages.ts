// The language plugins naur ships, by language ID (spec section 7). Extractors load their
// checksum-verified grammars, so they are created only for languages a repository uses.
import type { LangId, LanguagePlugin, RegionExtractor } from '@naur/core';
import { createCSharpExtractor, csharpPlugin } from '@naur/lang-csharp';
import { createGoExtractor, goPlugin } from '@naur/lang-go';
import { createJavaExtractor, javaPlugin } from '@naur/lang-java';
import { createJavaScriptExtractor, javascriptPlugin } from '@naur/lang-js';
import { createPythonExtractor, pythonPlugin } from '@naur/lang-python';
import { createRustExtractor, rustPlugin } from '@naur/lang-rust';
import { createTypeScriptExtractor, typescriptPlugin } from '@naur/lang-ts';

export interface Language {
  plugin: LanguagePlugin;
  createExtractor: () => Promise<RegionExtractor>;
}

export const LANGUAGES: Record<LangId, Language> = {
  ts: { plugin: typescriptPlugin(), createExtractor: createTypeScriptExtractor },
  js: { plugin: javascriptPlugin(), createExtractor: createJavaScriptExtractor },
  python: { plugin: pythonPlugin(), createExtractor: createPythonExtractor },
  rust: { plugin: rustPlugin(), createExtractor: createRustExtractor },
  go: { plugin: goPlugin(), createExtractor: createGoExtractor },
  java: { plugin: javaPlugin(), createExtractor: createJavaExtractor },
  csharp: { plugin: csharpPlugin(), createExtractor: createCSharpExtractor },
};

/** The language of a file by its extension, among the enabled languages. */
export function languageOf(file: string, enabled: readonly LangId[]): LangId | undefined {
  const lower = file.toLowerCase();
  return enabled.find((id) => LANGUAGES[id].plugin.extensions.some((ext) => lower.endsWith(ext)));
}
