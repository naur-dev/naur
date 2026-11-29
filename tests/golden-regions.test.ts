import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { RegionExtractor } from '@naur/core';
import { createCSharpExtractor } from '@naur/lang-csharp';
import { createGoExtractor } from '@naur/lang-go';
import { createJavaExtractor } from '@naur/lang-java';
import { createJavaScriptExtractor } from '@naur/lang-js';
import { createPythonExtractor } from '@naur/lang-python';
import { createRustExtractor } from '@naur/lang-rust';
import { createTypeScriptExtractor } from '@naur/lang-ts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildFixtures,
  type ExpectedRegion,
  FILES_PER_LANGUAGE,
  type FixtureLang,
} from '../fixtures/make-fixtures.ts';

// Phase 1 and 2 acceptance: 100% of expected regions found and no false regions on every
// golden fixture (spec section 7.1: at least 20 fixture files per language).
const fixturesDir = resolve(import.meta.dirname, '..', 'fixtures', 'regions');
const LANGS: readonly FixtureLang[] = ['ts', 'js', 'python', 'rust', 'go', 'java', 'csharp'];

const extractors = new Map<FixtureLang, RegionExtractor>();
beforeAll(async () => {
  extractors.set('ts', await createTypeScriptExtractor());
  extractors.set('js', await createJavaScriptExtractor());
  extractors.set('python', await createPythonExtractor());
  extractors.set('rust', await createRustExtractor());
  extractors.set('go', await createGoExtractor());
  extractors.set('java', await createJavaExtractor());
  extractors.set('csharp', await createCSharpExtractor());
});

const committed = (lang: FixtureLang) =>
  readdirSync(join(fixturesDir, lang))
    .filter((f) => !f.endsWith('.expected.json'))
    .sort();

describe('golden fixtures are up to date', () => {
  it('match fixtures/make-fixtures.ts (run "pnpm fixtures:update" after changing it)', () => {
    for (const file of buildFixtures()) {
      const dir = join(fixturesDir, file.lang);
      expect(readFileSync(join(dir, file.path), 'utf8'), file.path).toBe(file.source);
      const expected = JSON.parse(readFileSync(join(dir, `${file.path}.expected.json`), 'utf8'));
      expect(expected, `${file.path}.expected.json`).toEqual(file.expected);
    }
  });

  it.each(LANGS)('%s has at least 20 fixture files', (lang) => {
    expect(committed(lang).length).toBeGreaterThanOrEqual(20);
    expect(FILES_PER_LANGUAGE).toBeGreaterThanOrEqual(20);
  });

  it('covers CRLF line endings and every region kind', () => {
    const all = buildFixtures();
    expect(all.some((f) => f.source.includes('\r\n'))).toBe(true);
    const kinds = new Set(all.flatMap((f) => f.expected.map((r) => r.kind)));
    expect([...kinds].sort()).toEqual(['constructor', 'function', 'method']);
  });
});

describe.each(LANGS)('golden regions: %s', (lang) => {
  it.each(committed(lang))('%s', (file) => {
    const dir = join(fixturesDir, lang);
    const source = readFileSync(join(dir, file), 'utf8');
    const expected = JSON.parse(
      readFileSync(join(dir, `${file}.expected.json`), 'utf8'),
    ) as ExpectedRegion[];
    const extractor = extractors.get(lang);
    if (!extractor) throw new Error(`no extractor for ${lang}`);

    const actual = extractor.extract(`fixtures/${file}`, source).map((r) => ({
      kind: r.kind,
      name: r.name,
      qualifiedName: r.qualifiedName,
      startLine: r.startLine,
      endLine: r.endLine,
    }));
    // Exact equality: every expected region found, and no region that is not expected.
    expect(actual).toEqual(expected);
  });
});
