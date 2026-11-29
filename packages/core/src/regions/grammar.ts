import { Language, Parser } from 'web-tree-sitter';
import { sha256 } from '../hash.ts';

/** Thrown when a grammar file does not match the checksum pinned in its manifest. */
export class GrammarChecksumError extends Error {
  override readonly name = 'GrammarChecksumError';
  readonly file: string;
  readonly expected: string;
  readonly actual: string;

  constructor(file: string, expected: string, actual: string) {
    super(
      `Grammar ${file} does not match its pinned checksum (expected sha256 ${expected}, got ${actual}). ` +
        'Reinstall naur; if you are developing naur, run "pnpm grammars:update".',
    );
    this.file = file;
    this.expected = expected;
    this.actual = actual;
  }
}

/** One grammar file and how to read it (reading is the caller's I/O). */
export interface GrammarSource {
  file: string;
  sha256: string;
  read(): Promise<Uint8Array>;
}

let initialised: Promise<void> | undefined;

/** Initialises the tree-sitter WebAssembly runtime once per process. */
export function initTreeSitter(): Promise<void> {
  initialised ??= Parser.init();
  return initialised;
}

/** Verifies a grammar's checksum, then loads it. */
export async function loadGrammar(source: GrammarSource): Promise<Language> {
  const bytes = await source.read();
  const actual = sha256(bytes);
  if (actual !== source.sha256) throw new GrammarChecksumError(source.file, source.sha256, actual);
  await initTreeSitter();
  return Language.load(bytes);
}
