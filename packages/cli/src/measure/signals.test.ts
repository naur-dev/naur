import type { Region } from '@naur/core';
import { describe, expect, it } from 'vitest';
import { calleeName } from './regions.ts';
import {
  callersByName,
  callName,
  type SignalFile,
  testGapOf,
  testIndex,
  testStem,
} from './signals.ts';

const region = (
  file: string,
  name: string,
  start: number,
  end: number,
  kind: Region['kind'] = 'function',
  qualifiedName = name,
): Region => ({
  id: `${file}#${qualifiedName}`,
  file,
  lang: 'ts',
  kind,
  name,
  qualifiedName,
  startLine: start,
  endLine: end,
  contentHash: '',
  loc: end - start + 1,
});

describe('fan-in and test gap (simple version until Phase 8)', () => {
  const files: SignalFile[] = [
    {
      file: 'src/invoice.ts',
      isTest: false,
      regions: [region('src/invoice.ts', 'total', 1, 10), region('src/invoice.ts', 'tax', 12, 20)],
      // total calls tax twice (one caller); tax calls itself (not a caller); top level calls total.
      calls: [
        { name: 'tax', line: 3 },
        { name: 'tax', line: 4 },
        { name: 'tax', line: 15 },
        { name: 'total', line: 25 },
      ],
    },
    {
      file: 'src/cart.ts',
      isTest: false,
      regions: [
        region('src/cart.ts', 'checkout', 1, 9),
        region('src/cart.ts', 'Cart', 10, 20, 'constructor', 'Cart.constructor'),
      ],
      calls: [
        { name: 'tax', line: 2 },
        { name: 'total', line: 3 },
      ],
    },
    {
      file: 'src/invoice.test.ts',
      isTest: true,
      regions: [],
      calls: [
        { name: 'total', line: 4 },
        { name: 'Cart', line: 5 },
      ],
    },
  ];

  it('counts distinct callers outside test files', () => {
    const callers = callersByName(files);
    expect(callers.get('tax')?.size).toBe(2); // total, checkout
    expect(callers.get('total')?.size).toBe(2); // invoice.ts top level, checkout
    expect(callers.has('Cart')).toBe(false); // only a test calls it
  });

  it('gives 0 for a region a test calls, 0.5 when only its file has tests, 1 otherwise', () => {
    const index = testIndex(files);
    expect(testGapOf(region('src/invoice.ts', 'total', 1, 10), index)).toBe(0);
    expect(testGapOf(region('src/invoice.ts', 'tax', 12, 20), index)).toBe(0.5);
    expect(testGapOf(region('src/cart.ts', 'checkout', 1, 9), index)).toBe(1);
    expect(
      testGapOf(region('src/cart.ts', 'Cart', 10, 20, 'constructor', 'Cart.constructor'), index),
    ).toBe(0);
  });

  it('names constructors by their class', () => {
    expect(callName(region('a.ts', 'constructor', 1, 3, 'constructor', 'Cart.constructor'))).toBe(
      'Cart',
    );
    expect(callName(region('a.py', '__init__', 1, 3, 'constructor', 'Cart.__init__'))).toBe('Cart');
    expect(callName(region('a.ts', 'run', 1, 3))).toBe('run');
  });

  it('strips test markers from file names', () => {
    expect(testStem('src/Invoice.test.ts')).toBe('invoice');
    expect(testStem('tests/test_invoice.py')).toBe('invoice');
    expect(testStem('pkg/invoice_test.go')).toBe('invoice');
    expect(testStem('src/test/java/InvoiceTest.java')).toBe('invoice');
    expect(testStem('Billing.Tests/InvoiceTests.cs')).toBe('invoice');
  });

  it('takes the called name from a callee expression', () => {
    expect(calleeName('this.repo.save')).toBe('save');
    expect(calleeName('a?.b')).toBe('b');
    expect(calleeName('pkg::module::run')).toBe('run');
    expect(calleeName('println!')).toBe('println');
    expect(calleeName('List<int>')).toBe('List');
    expect(calleeName('(x)')).toBeUndefined();
  });
});
