import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GrammarNotLoadedError, RegionExtractor } from '@naur/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTypeScriptExtractor, typescriptPlugin } from './plugin.ts';

let extractor: RegionExtractor;
beforeAll(async () => {
  extractor = await createTypeScriptExtractor();
});

describe('line endings and encodings', () => {
  const fn = ['function g() {', '  x();', '  y();', '}'];

  it('gives the same lines and hash with a stray CR in an earlier line', () => {
    const clean = extractor.extract('a.ts', ['// one two', ...fn].join('\n'));
    const stray = extractor.extract('a.ts', ['// one\rtwo', ...fn].join('\n'));
    expect(stray.map((r) => [r.startLine, r.endLine, r.loc, r.contentHash])).toEqual(
      clean.map((r) => [r.startLine, r.endLine, r.loc, r.contentHash]),
    );
  });

  it('ignores a UTF-8 byte order mark', () => {
    const plain = extractor.extract('a.ts', fn.join('\n'));
    const bom = extractor.extract('a.ts', `﻿${fn.join('\n')}`);
    expect(bom.map((r) => r.contentHash)).toEqual(plain.map((r) => r.contentHash));
  });
});

describe('named errors (CLAUDE.md code style)', () => {
  it('throws GrammarNotLoadedError for a grammar the extractor did not load', async () => {
    const partial = await RegionExtractor.create(typescriptPlugin(), []);
    expect(() => partial.extract('a.ts', 'function f() {}')).toThrow(GrammarNotLoadedError);
    expect(() => partial.extract('a.ts', 'function f() {}')).toThrow(/needs the grammar/);
  });
});

const byName = (source: string, file = 'src/billing.ts') =>
  new Map(extractor.extract(file, source).map((r) => [r.qualifiedName, r]));

describe('region IDs are stable when a function moves within its file (Phase 1 acceptance)', () => {
  const computeTotals = [
    'export function computeTotals(items: Item[]): number {',
    '  let total = 0;',
    '  for (const item of items) total += item.price;',
    '  return total;',
    '}',
  ];
  const service = [
    'export class InvoiceService {',
    '  create(order: Order): Invoice {',
    '    const invoice = new Invoice(order);',
    '    return invoice;',
    '  }',
    '}',
  ];
  const applyVat = [
    'const applyVat = (amount: number): number => {',
    '  const vat = amount * 0.2;',
    '  return amount + vat;',
    '};',
  ];

  it('keeps the ID and content hash of every region when the order changes', () => {
    const before = byName([computeTotals, service, applyVat].map((b) => b.join('\n')).join('\n\n'));
    const after = byName(
      [applyVat, service, computeTotals].map((b) => b.join('\n')).join('\n\n\n\n'),
    );
    expect([...before.keys()].sort()).toEqual([
      'InvoiceService.create',
      'applyVat',
      'computeTotals',
    ]);
    for (const [name, region] of before) {
      const moved = after.get(name);
      expect(moved?.id, name).toBe(region.id);
      expect(moved?.contentHash, name).toBe(region.contentHash);
      expect(moved?.startLine, name).not.toBe(region.startLine);
    }
  });

  it('keeps the content hash when only indentation and line endings change', () => {
    const lf = byName(computeTotals.join('\n'));
    const crlfIndented = byName(computeTotals.map((l) => `    ${l}`).join('\r\n'));
    expect(crlfIndented.get('computeTotals')?.contentHash).toBe(
      lf.get('computeTotals')?.contentHash,
    );
  });

  it('changes the content hash when the body changes', () => {
    const changed = [...computeTotals];
    changed[2] = '  for (const item of items) total -= item.price;';
    expect(byName(changed.join('\n')).get('computeTotals')?.contentHash).not.toBe(
      byName(computeTotals.join('\n')).get('computeTotals')?.contentHash,
    );
  });

  it('gives same-named regions distinct IDs by ordinal (getter and setter)', () => {
    const source = [
      'class A {',
      '  get v() {',
      '    const x = 1;',
      '    return x;',
      '  }',
      '  set v(value) {',
      '    this.x = value;',
      '    this.dirty = true;',
      '  }',
      '}',
    ].join('\n');
    const regions = extractor.extract('a.ts', source);
    expect(regions.map((r) => r.qualifiedName)).toEqual(['A.v', 'A.v']);
    expect(new Set(regions.map((r) => r.id)).size).toBe(2);
  });

  it('depends on the file path', () => {
    const a = byName(computeTotals.join('\n'), 'src/a.ts').get('computeTotals');
    const b = byName(computeTotals.join('\n'), 'src/b.ts').get('computeTotals');
    expect(a?.id).not.toBe(b?.id);
  });
});

describe('region details', () => {
  it('counts non-blank lines and honours min_region_loc', () => {
    const source = 'function f() {\n\n  return 1;\n}\n';
    expect(extractor.extract('a.ts', source)).toEqual([
      expect.objectContaining({
        name: 'f',
        startLine: 1,
        endLine: 4,
        loc: 3,
        lang: 'ts',
        file: 'a.ts',
      }),
    ]);
    expect(extractor.extract('a.ts', source, { minRegionLoc: 4 })).toEqual([]);
  });

  it('reports repo-relative POSIX paths', () => {
    const [region] = extractor.extract(
      'src\\deep\\a.ts',
      'function f() {\n  const a = 1;\n  return a;\n}',
    );
    expect(region?.file).toBe('src/deep/a.ts');
  });

  it('gives the same output for the same input (deterministic)', () => {
    const source = readFileSync(
      resolve(import.meta.dirname, '../../../fixtures/regions/ts/01.ts'),
      'utf8',
    );
    expect(JSON.stringify(extractor.extract('x.ts', source))).toBe(
      JSON.stringify(extractor.extract('x.ts', source)),
    );
  });

  it('survives syntax errors without throwing', () => {
    expect(() => extractor.extract('a.ts', 'function f( {\n  return\n')).not.toThrow();
  });
});

describe('typescript plugin', () => {
  it('uses the TSX grammar only for .tsx', () => {
    const plugin = typescriptPlugin();
    expect(plugin.grammarFor('a.tsx')).toBe('tree-sitter-tsx.wasm');
    expect(plugin.grammarFor('a.TSX')).toBe('tree-sitter-tsx.wasm');
    for (const file of ['a.ts', 'a.mts', 'a.cts']) {
      expect(plugin.grammarFor(file)).toBe('tree-sitter-typescript.wasm');
    }
    expect(plugin.extensions).toEqual(['.ts', '.tsx', '.mts', '.cts']);
  });

  it('parses JSX in .tsx files', () => {
    const source = 'export function A() {\n  const t = 1;\n  return <div>{t}</div>;\n}\n';
    expect(extractor.extract('a.tsx', source).map((r) => r.name)).toEqual(['A']);
  });
});

describe('performance (spec section 21.2)', () => {
  it('parses a 50,000-line TypeScript repository in under 5 seconds', () => {
    const dir = resolve(import.meta.dirname, '../../../fixtures/regions/ts');
    const sources = readdirSync(dir)
      .filter((f) => !f.endsWith('.json'))
      .map((f) => ({ file: f, text: readFileSync(join(dir, f), 'utf8') }));
    const files: { file: string; text: string }[] = [];
    let lines = 0;
    for (let i = 0; lines < 50_000; i++) {
      const s = sources[i % sources.length] as { file: string; text: string };
      files.push({ file: `src/m${i}/${s.file}`, text: s.text });
      lines += s.text.split('\n').length;
    }

    const started = performance.now();
    let regions = 0;
    for (const f of files) regions += extractor.extract(f.file, f.text).length;
    const ms = performance.now() - started;

    expect(lines).toBeGreaterThanOrEqual(50_000);
    expect(regions).toBeGreaterThan(5_000);
    expect(ms).toBeLessThan(5_000);
  }, 30_000);
});
