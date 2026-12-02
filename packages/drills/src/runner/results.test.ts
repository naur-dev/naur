// Golden tests: the result parsers on real output of each test runner (fixtures/test-results).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseCargoText,
  parseGoTestJson,
  parseJestJson,
  parseJUnit,
  parseTrx,
  parseXml,
  type TestResult,
} from './results.ts';

const dir = resolve(import.meta.dirname, '../../../../fixtures/test-results');
const read = (file: string) => readFileSync(join(dir, file), 'utf8');
const summary = (results: TestResult[]) => ({
  passed: results.filter((r) => r.status === 'passed').length,
  failed: results.filter((r) => r.status === 'failed').map((r) => r.name),
});

describe('result parsers on real runner output', () => {
  it('reads vitest JUnit XML', () => {
    expect(summary(parseJUnit(read('vitest-pass.xml')))).toEqual({ passed: 5, failed: [] });
    expect(summary(parseJUnit(read('vitest-fail.xml')))).toEqual({
      passed: 4,
      failed: ['src/calc.test.ts > total > adds prices'],
    });
  });

  it('reads pytest JUnit XML', () => {
    expect(summary(parseJUnit(read('pytest-pass.xml')))).toEqual({ passed: 5, failed: [] });
    expect(summary(parseJUnit(read('pytest-fail.xml')))).toEqual({
      passed: 4,
      failed: ['tests.test_calc > test_adds_prices'],
    });
  });

  it('reads Maven surefire XML', () => {
    expect(summary(parseJUnit(read('surefire-pass.xml')))).toEqual({ passed: 5, failed: [] });
    expect(summary(parseJUnit(read('surefire-fail.xml')))).toEqual({
      passed: 4,
      failed: ['calc.CalcTest > addsPrices'],
    });
  });

  it('reads go test -json', () => {
    expect(summary(parseGoTestJson(read('go-pass.jsonl')))).toEqual({ passed: 5, failed: [] });
    expect(summary(parseGoTestJson(read('go-fail.jsonl')))).toEqual({
      passed: 4,
      failed: ['example.com/calc > TestAddsPrices'],
    });
  });

  it('reads cargo test output', () => {
    expect(summary(parseCargoText(read('cargo-pass.txt')))).toEqual({ passed: 5, failed: [] });
    expect(summary(parseCargoText(read('cargo-fail.txt')))).toEqual({
      passed: 4,
      failed: ['adds_prices'],
    });
  });

  it('reads dotnet TRX', () => {
    expect(summary(parseTrx(read('dotnet-pass.trx')))).toEqual({ passed: 5, failed: [] });
    expect(summary(parseTrx(read('dotnet-fail.trx')))).toEqual({
      passed: 4,
      failed: ['NaurFixture.CalcTests.AddsPrices'],
    });
  });

  it('reads jest --json (written by hand: jest is not installed for the fixtures)', () => {
    const json = JSON.stringify({
      testResults: [
        {
          assertionResults: [
            { fullName: 'total adds prices', status: 'failed' },
            { fullName: 'total is zero', status: 'passed' },
            { fullName: 'clamp todo', status: 'pending' },
          ],
        },
      ],
    });
    expect(parseJestJson(json)).toEqual([
      { name: 'total adds prices', status: 'failed' },
      { name: 'total is zero', status: 'passed' },
      { name: 'clamp todo', status: 'skipped' },
    ]);
  });

  it('gives no tests for unreadable input, never an exception', () => {
    expect(parseJUnit('')).toEqual([]);
    expect(parseJUnit('<not xml')).toEqual([]);
    expect(parseTrx('garbage')).toEqual([]);
    expect(parseJestJson('{')).toEqual([]);
    expect(parseGoTestJson('{bad\n')).toEqual([]);
    expect(parseCargoText('error[E0308]: mismatched types')).toEqual([]);
  });

  it('treats pytest errors as errors (setup failed) but other runners’ errors as failures', () => {
    const xml =
      '<testsuite><testcase classname="t" name="a"><error message="fixture"/></testcase></testsuite>';
    expect(parseJUnit(xml)).toEqual([{ name: 't > a', status: 'failed', message: 'fixture' }]);
    expect(parseJUnit(xml, { errorIsFailure: false })).toEqual([
      { name: 't > a', status: 'error', message: 'fixture' },
    ]);
  });

  it('keeps ">" inside attribute values and out-of-range references', () => {
    const root = parseXml('<a x="1 > 0" y="&#x110000;"><b/></a>');
    expect(root.children[0]?.attributes).toEqual({ x: '1 > 0', y: '&#x110000;' });
    expect(root.children[0]?.children.map((c) => c.name)).toEqual(['b']);
  });

  it('decodes entities and skips CDATA and comments', () => {
    const root = parseXml(
      '<?xml version="1.0"?><!-- c --><a x="1 &lt; 2 &amp; &#65;"><![CDATA[<b/>]]><c/></a>',
    );
    expect(root.children[0]?.attributes.x).toBe('1 < 2 & A');
    expect(root.children[0]?.children.map((c) => c.name)).toEqual(['c']);
  });
});
