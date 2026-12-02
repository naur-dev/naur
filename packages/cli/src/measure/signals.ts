// Fan-in and test gap (spec section 8), from the call graph (section 10.3):
//   fan-in:  distinct callers of the region outside test files (other regions, or a file's
//            top-level code), counting only calls resolved to exactly this region
//   testGap: 0 if a test calls the region (a resolved call); 0.5 if its file has a test file
//            with the same base name (invoice.ts and invoice.test.ts); 1 otherwise
import type { CallGraph, Region } from '@naur/core';

/** A file's base name without extension and test markers: "src/Invoice.test.ts" → "invoice". */
export function testStem(file: string): string {
  const base = file.slice(file.lastIndexOf('/') + 1);
  const stem = base.slice(0, base.indexOf('.') === -1 ? base.length : base.indexOf('.'));
  return stem
    .replace(/^test_/i, '')
    .replace(/(_test|Tests?)$/, '')
    .toLowerCase();
}

/** Stems of the test files. */
export function testStems(files: readonly { file: string; isTest: boolean }[]): Set<string> {
  return new Set(files.filter((f) => f.isTest).map((f) => testStem(f.file)));
}

export function fanInOf(regionId: string, graph: Pick<CallGraph, 'callers'>): number {
  return graph.callers.get(regionId)?.size ?? 0;
}

export function testGapOf(
  region: Pick<Region, 'id' | 'file'>,
  graph: Pick<CallGraph, 'calledFromTests'>,
  stems: ReadonlySet<string>,
): 0 | 0.5 | 1 {
  if (graph.calledFromTests.has(region.id)) return 0;
  if (stems.has(testStem(region.file))) return 0.5;
  return 1;
}
