import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchesAnyGlob, type RegionExtractor } from '@naur/core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createPythonExtractor, PYTHON_TEST_FILE_GLOBS, pythonPlugin } from './plugin.ts';
import { detectPythonTestCommand } from './test-command.ts';

let extractor: RegionExtractor;
beforeAll(async () => {
  extractor = await createPythonExtractor();
});

describe('python region IDs are stable when a function moves (Phase 1 acceptance)', () => {
  const blocks = [
    ['def compute_total(items):', '    total = sum(i.price for i in items)', '    return total'],
    [
      'class Account:',
      '    def deposit(self, amount):',
      '        self.balance += amount',
      '        return self.balance',
    ],
    [
      '@cache',
      'def fib(n):',
      '    if n < 2:',
      '        return n',
      '    return fib(n - 1) + fib(n - 2)',
    ],
  ];
  const byName = (source: string) =>
    new Map(extractor.extract('app/billing.py', source).map((r) => [r.qualifiedName, r]));

  it('keeps IDs and content hashes when the order changes', () => {
    const before = byName(blocks.map((b) => b.join('\n')).join('\n\n'));
    const after = byName(
      [...blocks]
        .reverse()
        .map((b) => b.join('\n'))
        .join('\n\n\n'),
    );
    expect([...before.keys()].sort()).toEqual(['Account.deposit', 'compute_total', 'fib']);
    for (const [name, region] of before) {
      expect(after.get(name)?.id, name).toBe(region.id);
      expect(after.get(name)?.contentHash, name).toBe(region.contentHash);
    }
  });

  it('keeps the content hash when a function moves into a class (indentation only)', () => {
    const lines = blocks[0] ?? [];
    const top = byName(lines.join('\n')).get('compute_total');
    const nested = byName(['class K:', ...lines.map((l) => `    ${l}`)].join('\n')).get(
      'K.compute_total',
    );
    expect(nested?.contentHash).toBe(top?.contentHash);
    expect(nested?.id).not.toBe(top?.id);
  });

  it('keeps the content hash when only line endings change', () => {
    const source = blocks.map((b) => b.join('\n')).join('\n\n');
    const lf = byName(source);
    const crlf = byName(source.replace(/\n/g, '\r\n'));
    for (const [name, region] of lf) {
      expect(crlf.get(name)?.contentHash, name).toBe(region.contentHash);
      expect(crlf.get(name)?.startLine, name).toBe(region.startLine);
    }
  });

  it('does not count decorators towards the minimum size', () => {
    const decorated = ['@a', '@b', 'def tiny():', '    return 1'].join('\n');
    expect(extractor.extract('a.py', decorated)).toEqual([]);
    const [region] = extractor.extract(
      'a.py',
      ['@a', 'def f():', '    x = 1', '    return x'].join('\n'),
    );
    expect(region).toMatchObject({ startLine: 1, endLine: 4, loc: 3 });
  });
});

describe('python plugin', () => {
  it('handles .py files with one grammar', () => {
    expect(pythonPlugin().extensions).toEqual(['.py']);
    expect(pythonPlugin().grammarFor('a.py')).toBe('tree-sitter-python.wasm');
  });

  it.each([
    ['tests/test_api.py', true],
    ['pkg/test_api.py', true],
    ['pkg/api_test.py', true],
    ['pkg/tests/helpers.py', true],
    ['pkg/api.py', false],
    ['pkg/contest.py', false],
  ])('test file glob: %s -> %s', (path, expected) => {
    expect(matchesAnyGlob(path, PYTHON_TEST_FILE_GLOBS)).toBe(expected);
  });
});

describe('pytest detection (spec section 7)', () => {
  let dir = '';
  const project = (files: Record<string, string>) => {
    dir = mkdtempSync(join(tmpdir(), 'naur-py-'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return dir;
  };
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each([
    ['pytest.ini', { 'pytest.ini': '[pytest]\n' }],
    [
      'pyproject.toml [tool.pytest.ini_options]',
      { 'pyproject.toml': '[tool.pytest.ini_options]\naddopts = "-q"\n' },
    ],
    [
      'setup.cfg [tool:pytest]',
      { 'setup.cfg': '[metadata]\nname = x\n\n[tool:pytest]\ntestpaths = tests\n' },
    ],
  ])('detects pytest from %s', async (_label, files) => {
    const command = await detectPythonTestCommand(project(files));
    expect(command).toEqual({ runner: 'pytest', cwd: dir, argv: ['python', '-m', 'pytest'] });
  });

  it.each([
    ['no configuration', {}],
    ['pyproject.toml without pytest', { 'pyproject.toml': '[project]\nname = "x"\n' }],
    ['invalid pyproject.toml', { 'pyproject.toml': '[tool.pytest\n' }],
    ['setup.cfg without pytest', { 'setup.cfg': '[metadata]\nname = x\n' }],
  ])('finds nothing with %s', async (_label, files) => {
    expect(await detectPythonTestCommand(project(files))).toBeNull();
  });
});
