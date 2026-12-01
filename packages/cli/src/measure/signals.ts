// Fan-in and test gap (spec section 8), in the simple form used until the call graph of Phase 8:
// calls are matched to regions by the called name only.
//   fan-in:  distinct calling regions (outside test files) whose calls name the region
//   testGap: 0 if a test file calls the region's name; 0.5 if its file has a test file with the
//            same base name (invoice.ts and invoice.test.ts); 1 otherwise
import type { Region } from '@naur/core';
import type { CallSite } from './regions.ts';

export interface SignalFile {
  file: string;
  regions: readonly Region[];
  calls: readonly CallSite[];
  isTest: boolean;
}

/** The name calls use for a region: a constructor is called by its class name. */
export function callName(region: Pick<Region, 'kind' | 'name' | 'qualifiedName'>): string {
  if (region.kind !== 'constructor') return region.name;
  const parts = region.qualifiedName.split('.');
  return parts.length > 1 ? (parts.at(-2) as string) : region.name;
}

/** The innermost region containing a line, or undefined for top-level code. */
function enclosing(regions: readonly Region[], line: number): Region | undefined {
  let best: Region | undefined;
  for (const r of regions) {
    if (r.startLine <= line && line <= r.endLine) {
      if (!best || r.endLine - r.startLine < best.endLine - best.startLine) best = r;
    }
  }
  return best;
}

/** Distinct callers per called name. A caller is a region, or a file's top-level code. */
export function callersByName(files: readonly SignalFile[]): Map<string, Set<string>> {
  const callers = new Map<string, Set<string>>();
  for (const f of files) {
    if (f.isTest) continue;
    for (const call of f.calls) {
      const caller = enclosing(f.regions, call.line);
      // A function calling itself is not a caller.
      if (caller && callName(caller) === call.name) continue;
      const id = caller ? caller.id : `${f.file}\0top-level`;
      let set = callers.get(call.name);
      if (!set) {
        set = new Set();
        callers.set(call.name, set);
      }
      set.add(id);
    }
  }
  return callers;
}

/** A file's base name without extension and test markers: "src/Invoice.test.ts" → "invoice". */
export function testStem(file: string): string {
  const base = file.slice(file.lastIndexOf('/') + 1);
  const stem = base.slice(0, base.indexOf('.') === -1 ? base.length : base.indexOf('.'));
  return stem
    .replace(/^test_/i, '')
    .replace(/(_test|Tests?)$/, '')
    .toLowerCase();
}

export interface TestIndex {
  /** Names called from test files. */
  calledFromTests: Set<string>;
  /** Stems of test files. */
  testStems: Set<string>;
}

export function testIndex(files: readonly SignalFile[]): TestIndex {
  const calledFromTests = new Set<string>();
  const testStems = new Set<string>();
  for (const f of files) {
    if (!f.isTest) continue;
    testStems.add(testStem(f.file));
    for (const call of f.calls) calledFromTests.add(call.name);
  }
  return { calledFromTests, testStems };
}

export function testGapOf(
  region: Pick<Region, 'file' | 'kind' | 'name' | 'qualifiedName'>,
  index: TestIndex,
): 0 | 0.5 | 1 {
  if (index.calledFromTests.has(callName(region))) return 0;
  if (index.testStems.has(testStem(region.file))) return 0.5;
  return 1;
}
