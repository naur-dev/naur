import { describe, expect, it } from 'vitest';
import { calleeName } from './regions.ts';
import { fanInOf, testGapOf, testStem, testStems } from './signals.ts';

describe('fan-in and test gap from the call graph', () => {
  const graph = {
    callers: new Map([['tax', new Set(['total', 'src/cart.ts\0top-level'])]]),
    calledFromTests: new Set(['total']),
  };
  const stems = testStems([
    { file: 'src/invoice.ts', isTest: false },
    { file: 'src/invoice.test.ts', isTest: true },
  ]);

  it('counts distinct resolved callers', () => {
    expect(fanInOf('tax', graph)).toBe(2);
    expect(fanInOf('nobody', graph)).toBe(0);
  });

  it('gives 0 for a region a test calls, 0.5 when only its file has tests, 1 otherwise', () => {
    expect(testGapOf({ id: 'total', file: 'src/invoice.ts' }, graph, stems)).toBe(0);
    expect(testGapOf({ id: 'tax', file: 'src/invoice.ts' }, graph, stems)).toBe(0.5);
    expect(testGapOf({ id: 'checkout', file: 'src/cart.ts' }, graph, stems)).toBe(1);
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
