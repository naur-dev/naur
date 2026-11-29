import { describe, expect, it } from 'vitest';
import { globToRegExp, matchesAnyGlob, toPosixPath } from '../glob.ts';
import { sha1, sha256 } from '../hash.ts';
import { regionId } from './extract.ts';
import { GrammarChecksumError, loadGrammar } from './grammar.ts';
import { GrammarManifestSchema, grammarSourcesFromManifest } from './manifest.ts';
import { countNonBlank, normaliseBody, splitLines } from './text.ts';

describe('splitLines', () => {
  it('splits on LF and drops the CR of CRLF', () => {
    expect(splitLines('a\nb\r\nc')).toEqual(['a', 'b', 'c']);
  });

  it('keeps a lone CR inside its line, matching tree-sitter rows', () => {
    expect(splitLines('// one\rtwo\nnext')).toEqual(['// one\rtwo', 'next']);
  });

  it('removes a leading UTF-8 byte order mark', () => {
    expect(splitLines('﻿a\nb')).toEqual(['a', 'b']);
  });
});

describe('countNonBlank', () => {
  it('ignores whitespace-only lines', () => {
    expect(countNonBlank(['a', '', '   ', '\t', 'b'])).toBe(2);
  });
});

describe('normaliseBody', () => {
  it('drops blank lines and trailing whitespace', () => {
    expect(normaliseBody(['f() {  ', '', '  return 1;\t', '}'])).toBe('f() {\n  return 1;\n}');
  });

  it('removes common indentation, so re-indenting is not a change', () => {
    const flat = ['def f():', '    return 1'];
    const nested = ['    def f():', '        return 1'];
    expect(normaliseBody(nested)).toBe(normaliseBody(flat));
  });

  it('keeps relative indentation', () => {
    expect(normaliseBody(['  a', '    b'])).toBe('a\n  b');
  });

  it('handles an empty body', () => {
    expect(normaliseBody([])).toBe('');
  });
});

describe('regionId', () => {
  it('is sha1 of file, qualified name and ordinal joined with NUL', () => {
    expect(regionId('src/a.ts', 'A.m', 0)).toBe(sha1('src/a.ts\0A.m\x000'));
  });

  it('uses POSIX paths, so Windows paths give the same ID', () => {
    expect(regionId('src\\a.ts', 'A.m', 0)).toBe(regionId('src/a.ts', 'A.m', 0));
  });

  it('separates the parts unambiguously', () => {
    expect(regionId('a', 'b.c', 1)).not.toBe(regionId('a.b', 'c', 1));
    expect(regionId('a', 'b', 11)).not.toBe(regionId('a', 'b1', 1));
  });

  it('differs by ordinal', () => {
    expect(regionId('a', 'x', 0)).not.toBe(regionId('a', 'x', 1));
  });
});

describe('globs', () => {
  it.each([
    ['**/*.test.*', 'src/a.test.ts', true],
    ['**/*.test.*', 'a.test.js', true],
    ['**/*.test.*', 'src/atest.ts', false],
    ['**/__tests__/**', 'src/__tests__/deep/a.ts', true],
    ['**/__tests__/**', '__tests__/a.ts', true],
    ['**/__tests__/**', 'src/__tests__x/a.ts', false],
    ['**/test_*.py', 'pkg/test_api.py', true],
    ['**/test_*.py', 'pkg/my_test_api.py', false],
    ['**/*_test.py', 'api_test.py', true],
    ['**/tests/**', 'tests/unit/a.py', true],
    ['src/?.ts', 'src/a.ts', true],
    ['src/?.ts', 'src/ab.ts', false],
    ['*.ts', 'src/a.ts', false],
  ])('%s matches %s: %s', (glob, path, expected) => {
    expect(globToRegExp(glob).test(path)).toBe(expected);
  });

  it('escapes regular expression characters', () => {
    expect(matchesAnyGlob('a+b(c).ts', ['a+b(c).ts'])).toBe(true);
    expect(matchesAnyGlob('aab(c).ts', ['a+b(c).ts'])).toBe(false);
  });

  it('converts Windows paths to POSIX', () => {
    expect(toPosixPath('src\\lib\\a.ts')).toBe('src/lib/a.ts');
  });
});

describe('grammar checksums', () => {
  const bytes = new TextEncoder().encode('not really wasm');

  it('rejects a grammar whose bytes do not match the manifest', async () => {
    const source = { file: 'x.wasm', sha256: '0'.repeat(64), read: async () => bytes };
    await expect(loadGrammar(source)).rejects.toBeInstanceOf(GrammarChecksumError);
    await expect(loadGrammar(source)).rejects.toThrow(/does not match its pinned checksum/);
  });

  it('computes SHA-256 in hex', () => {
    expect(sha256(new Uint8Array())).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
});

describe('grammar manifest', () => {
  const valid = {
    schemaVersion: 1,
    npmPackage: 'tree-sitter-x',
    version: '1.0.0',
    npmIntegrity: 'sha512-abc',
    grammars: [{ file: 'tree-sitter-x.wasm', sha256: 'a'.repeat(64) }],
  };

  it('turns a manifest into grammar sources that read lazily', async () => {
    const reads: string[] = [];
    const sources = grammarSourcesFromManifest(valid, async (file) => {
      reads.push(file);
      return new Uint8Array();
    });
    expect(sources.map((s) => [s.file, s.sha256])).toEqual([
      ['tree-sitter-x.wasm', 'a'.repeat(64)],
    ]);
    expect(reads).toEqual([]);
    await sources[0]?.read();
    expect(reads).toEqual(['tree-sitter-x.wasm']);
  });

  it.each([
    ['a wrong schema version', { ...valid, schemaVersion: 2 }],
    ['no grammars', { ...valid, grammars: [] }],
    [
      'a path in the file name',
      { ...valid, grammars: [{ file: '../x.wasm', sha256: 'a'.repeat(64) }] },
    ],
    ['a short checksum', { ...valid, grammars: [{ file: 'x.wasm', sha256: 'abc' }] }],
  ])('rejects %s', (_label, manifest) => {
    expect(GrammarManifestSchema.safeParse(manifest).success).toBe(false);
  });
});
