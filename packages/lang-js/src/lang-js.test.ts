import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchesAnyGlob, type RegionExtractor } from '@naur/core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createJavaScriptExtractor, JS_TEST_FILE_GLOBS, javascriptPlugin } from './plugin.ts';
import { detectJsTestCommand } from './test-command.ts';

let extractor: RegionExtractor;
beforeAll(async () => {
  extractor = await createJavaScriptExtractor();
});

describe('javascript plugin', () => {
  it('covers .js, .jsx, .mjs and .cjs with one grammar', () => {
    const plugin = javascriptPlugin();
    expect(plugin.extensions).toEqual(['.js', '.jsx', '.mjs', '.cjs']);
    expect(plugin.grammarFor('a.jsx')).toBe('tree-sitter-javascript.wasm');
  });

  it('finds regions and ships a call query', () => {
    const source = 'function a() {\n  b();\n  return new C();\n}\n';
    expect(extractor.extract('a.js', source).map((r) => r.qualifiedName)).toEqual(['a']);
    expect(javascriptPlugin().callQuery).toContain('@call');
  });

  it('keeps lines and content hash when only line endings change', () => {
    const source =
      'function a() {\n  b();\n  return new C();\n}\n\nconst f = () => {\n  g();\n  h();\n};\n';
    const pick = (s: string) =>
      extractor.extract('a.js', s).map((r) => [r.qualifiedName, r.startLine, r.contentHash]);
    expect(pick(source.replace(/\n/g, '\r\n'))).toEqual(pick(source));
  });

  it.each([
    ['src/a.test.ts', true],
    ['src/a.spec.js', true],
    ['src/__tests__/a.js', true],
    ['src/a.ts', false],
    ['src/latest.ts', false],
  ])('test file glob: %s -> %s', (path, expected) => {
    expect(matchesAnyGlob(path, JS_TEST_FILE_GLOBS)).toBe(expected);
  });
});

describe('vitest / jest detection (spec section 7)', () => {
  let dir = '';
  const project = (packageJson: string | undefined) => {
    dir = mkdtempSync(join(tmpdir(), 'naur-js-'));
    if (packageJson !== undefined) writeFileSync(join(dir, 'package.json'), packageJson);
    return dir;
  };
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('detects vitest and builds its own related-test command', async () => {
    const command = await detectJsTestCommand(project('{"devDependencies":{"vitest":"^5"}}'));
    expect(command?.runner).toBe('vitest');
    expect(command?.argv).toEqual(['vitest', 'run']);
    expect(command?.relatedArgv?.(['src/a.ts'])).toEqual([
      'vitest',
      'related',
      '--run',
      'src/a.ts',
    ]);
  });

  it('detects jest', async () => {
    const command = await detectJsTestCommand(project('{"dependencies":{"jest":"30"}}'));
    expect(command?.runner).toBe('jest');
    expect(command?.relatedArgv?.(['a.js'])).toEqual(['jest', '--findRelatedTests', 'a.js']);
  });

  it('prefers vitest when both are present', async () => {
    const command = await detectJsTestCommand(
      project('{"devDependencies":{"jest":"30","vitest":"5"}}'),
    );
    expect(command?.runner).toBe('vitest');
  });

  it('never uses package.json scripts (spec section 13, rule 6)', async () => {
    const command = await detectJsTestCommand(
      project('{"scripts":{"test":"rm -rf / && vitest"},"devDependencies":{"vitest":"5"}}'),
    );
    expect(command?.argv.join(' ')).not.toContain('rm');
  });

  it.each([
    ['no package.json', undefined],
    ['invalid JSON', '{'],
    ['no test runner', '{"devDependencies":{"mocha":"10"}}'],
    ['a wrong shape', '{"devDependencies":["vitest"]}'],
  ])('finds nothing with %s', async (_label, packageJson) => {
    expect(await detectJsTestCommand(project(packageJson))).toBeNull();
  });
});
