import { describe, expect, it } from 'vitest';
import { buildCallGraph, callNameOf, type GraphFile, splitCallee } from './callgraph.ts';
import { createModuleResolver, parseImport } from './imports.ts';

describe('parseImport', () => {
  it('reads JavaScript and TypeScript imports', () => {
    expect(parseImport('ts', "import x, { a as b, type T } from './m';")).toEqual([
      { local: 'x', imported: 'default', kind: 'named', module: './m' },
      { local: 'b', imported: 'a', kind: 'named', module: './m' },
      { local: 'T', imported: 'T', kind: 'named', module: './m' },
    ]);
    expect(parseImport('js', "import * as ns from '../n.js';")).toEqual([
      { local: 'ns', kind: 'namespace', module: '../n.js' },
    ]);
    expect(parseImport('js', "const { format: fmt, parse } = require('./util');")).toEqual([
      { local: 'fmt', imported: 'format', kind: 'named', module: './util' },
      { local: 'parse', imported: 'parse', kind: 'named', module: './util' },
    ]);
    expect(parseImport('js', "const u = require('./util');")).toEqual([
      { local: 'u', kind: 'namespace', module: './util' },
    ]);
  });

  it('reads Python, Go, Rust, Java and C# imports', () => {
    expect(parseImport('python', 'from .m import f as g, h')).toEqual([
      { local: 'g', imported: 'f', kind: 'named', module: '.m' },
      { local: 'h', imported: 'h', kind: 'named', module: '.m' },
    ]);
    expect(parseImport('python', 'import a.b as c, d')).toEqual([
      { local: 'c', kind: 'namespace', module: 'a.b' },
      { local: 'd', kind: 'namespace', module: 'd' },
    ]);
    expect(parseImport('go', 'u "example.com/x/util"')).toEqual([
      { local: 'u', kind: 'namespace', module: 'example.com/x/util' },
    ]);
    expect(parseImport('go', '"example.com/x/v2"')[0]?.local).toBe('x');
    expect(parseImport('go', '_ "embed"')).toEqual([]);
    expect(parseImport('rust', 'use crate::a::{b, c as d};')).toEqual([
      { local: 'b', imported: 'b', kind: 'named', module: 'crate::a' },
      { local: 'd', imported: 'c', kind: 'named', module: 'crate::a' },
    ]);
    // "basic" contains "as" but is not an alias.
    expect(parseImport('rust', 'use crate::basic;')).toEqual([
      { local: 'basic', imported: 'basic', kind: 'named', module: 'crate' },
    ]);
    expect(parseImport('rust', 'pub mod util;')).toEqual([
      { local: 'util', kind: 'namespace', module: 'self::util' },
    ]);
    expect(parseImport('java', 'import static calc.Util.max;')).toEqual([
      { local: 'max', imported: 'max', kind: 'named', module: 'calc.Util' },
    ]);
    expect(parseImport('java', 'import java.util.*;')).toEqual([
      { local: '*', kind: 'namespace', module: 'java.util' },
    ]);
    expect(parseImport('csharp', 'using M = A.B;')).toEqual([
      { local: 'M', kind: 'namespace', module: 'A.B' },
    ]);
  });
});

describe('createModuleResolver', () => {
  const files = [
    'src/util.ts',
    'src/lib/index.ts',
    'pkg/util.py',
    'pkg/sub/__init__.py',
    'util/util.go',
    'src/money.rs',
    'src/lib.rs',
    'src/main/java/shop/util/Util.java',
    'Util.cs',
  ];
  const resolve = createModuleResolver(files, {
    goModule: 'example.com/shop',
    namespaces: new Map([['Shop.Util', ['Util.cs']]]),
  });

  it('resolves modules inside the repository and marks the rest external', () => {
    expect(resolve('src/a.ts', './util', 'ts')).toEqual(['src/util.ts']);
    expect(resolve('src/a.ts', './util.js', 'ts')).toEqual(['src/util.ts']);
    expect(resolve('src/a.ts', './lib', 'ts')).toEqual(['src/lib/index.ts']);
    expect(resolve('src/a.ts', 'react', 'ts')).toBe('external');
    expect(resolve('pkg/m.py', '.util', 'python')).toEqual(['pkg/util.py']);
    expect(resolve('x.py', 'pkg.sub', 'python')).toEqual(['pkg/sub/__init__.py']);
    expect(resolve('x.py', 'requests', 'python')).toBe('external');
    expect(resolve('a/a.go', 'example.com/shop/util', 'go')).toEqual(['util/util.go']);
    expect(resolve('a/a.go', 'fmt', 'go')).toBe('external');
    expect(resolve('src/report.rs', 'crate::money', 'rust')).toEqual(['src/money.rs']);
    expect(resolve('src/lib.rs', 'self::money', 'rust')).toEqual(['src/money.rs']);
    expect(resolve('src/report.rs', 'serde', 'rust')).toBe('external');
    // Integration tests import the crate by its package name.
    const withCrate = createModuleResolver(files, { rustCrates: [{ dir: '.', name: 'shop' }] });
    expect(withCrate('tests/it.rs', 'shop::money', 'rust')).toEqual(['src/money.rs']);
    expect(resolve('tests/it.rs', 'shop::money', 'rust')).toBe('external');
    // A workspace: crate:: is the file's own crate; another crate is reached by its name.
    const ws = createModuleResolver(
      [
        'core/src/lib.rs',
        'core/src/money.rs',
        'app/src/main.rs',
        'app/src/money.rs',
        'app/tests/it.rs',
        'app/tests/helpers/mod.rs',
      ],
      {
        rustCrates: [
          { dir: 'core', name: 'core' },
          { dir: 'app', name: 'app' },
        ],
      },
    );
    expect(ws('app/src/main.rs', 'crate::money', 'rust')).toEqual(['app/src/money.rs']);
    expect(ws('core/src/lib.rs', 'crate::money', 'rust')).toEqual(['core/src/money.rs']);
    expect(ws('app/src/main.rs', 'core::money', 'rust')).toEqual(['core/src/money.rs']);
    // An integration test is a crate root: `mod helpers;` is tests/helpers/mod.rs.
    expect(ws('app/tests/it.rs', 'self::helpers', 'rust')).toEqual(['app/tests/helpers/mod.rs']);
    expect(resolve('A.java', 'shop.util.Util', 'java')).toEqual([
      'src/main/java/shop/util/Util.java',
    ]);
    expect(resolve('A.java', 'java.util.List', 'java')).toBe('external');
    expect(resolve('A.cs', 'Shop.Util', 'csharp')).toEqual(['Util.cs']);
    expect(resolve('A.cs', 'System.Linq', 'csharp')).toBe('external');
  });
});

describe('splitCallee and callNameOf', () => {
  it('splits a callee into qualifier and name', () => {
    expect(splitCallee('this.repo.save')).toEqual({ name: 'save', qualifier: 'this.repo' });
    expect(splitCallee('crate::util::parse')).toEqual({ name: 'parse', qualifier: 'crate::util' });
    expect(splitCallee('Util.format(parse("1"))')).toEqual({ name: 'format', qualifier: 'Util' });
    expect(splitCallee('java.util.ArrayList<>')).toEqual({
      name: 'ArrayList',
      qualifier: 'java.util',
    });
    expect(splitCallee('f')).toEqual({ name: 'f' });
    expect(splitCallee('(x)')).toBeUndefined();
  });

  it('calls a constructor by its class name', () => {
    expect(
      callNameOf({ kind: 'constructor', name: '__init__', qualifiedName: 'Money.__init__' }),
    ).toBe('Money');
    expect(callNameOf({ kind: 'method', name: 'add', qualifiedName: 'Money.add' })).toBe('add');
  });
});

describe('buildCallGraph', () => {
  const region = (
    id: string,
    name: string,
    start: number,
    end: number,
    kind: 'function' | 'method' = 'function',
    qualifiedName = name,
  ) => ({
    id,
    kind,
    name,
    qualifiedName,
    startLine: start,
    endLine: end,
  });
  const files: GraphFile[] = [
    {
      file: 'a.ts',
      lang: 'ts',
      isTest: false,
      regions: [region('f', 'f', 1, 5), region('g', 'g', 6, 9)],
      // f calls g twice, an unknown method, and a library function.
      calls: [
        { name: 'g', line: 2 },
        { name: 'g', line: 3 },
        { name: 'h', qualifier: 'obj', line: 4 },
        { name: 'parseInt', line: 4 },
      ],
      imports: [],
    },
    {
      file: 'b.ts',
      lang: 'ts',
      isTest: false,
      regions: [region('h', 'h', 1, 3, 'method', 'B.h')],
      calls: [],
      imports: [],
    },
    {
      file: 'a.test.ts',
      lang: 'ts',
      isTest: true,
      regions: [],
      calls: [{ name: 'f', line: 1 }],
      imports: [{ local: 'f', imported: 'f', kind: 'named', module: './a' }],
    },
  ];
  const graph = buildCallGraph(files, createModuleResolver(files.map((f) => f.file)));

  it('records callers outside tests, calls from tests, ordered callees and coverage', () => {
    expect([...(graph.callers.get('g') ?? [])]).toEqual(['f']);
    expect(graph.callers.get('f')).toBeUndefined();
    expect(graph.calledFromTests.has('f')).toBe(true);
    expect(graph.callees.get('f')?.map((c) => c.line)).toEqual([2, 3]);
    // f made 4 calls: 2 resolved, parseInt external (decided), obj.h ambiguous.
    expect(graph.coverage.get('f')).toEqual({ total: 4, decided: 3 });
    expect(graph.calls.find((c) => c.name === 'h')?.status).toBe('ambiguous');
    expect(graph.calls.find((c) => c.name === 'parseInt')?.status).toBe('external');
  });
});

describe('buildCallGraph: names unique in the whole repository (spec section 10.3)', () => {
  const fn = (
    id: string,
    name: string,
    line: number,
    kind: 'function' | 'method' = 'function',
  ) => ({
    id,
    kind,
    name,
    qualifiedName: kind === 'method' ? `C.${name}` : name,
    startLine: line,
    endLine: line + 2,
  });
  const file = (
    path: string,
    lang: GraphFile['lang'],
    regions: GraphFile['regions'],
    calls: GraphFile['calls'],
  ): GraphFile => ({
    file: path,
    lang,
    isTest: false,
    regions,
    calls,
    imports: [],
  });
  const files: GraphFile[] = [
    file(
      'a/use.ts',
      'ts',
      [fn('caller', 'caller', 1)],
      [
        { name: 'unique', line: 2 },
        { name: 'twice', line: 2 },
        { name: 'parseInt', line: 2 },
        { name: 'save', qualifier: 'this', line: 3 },
      ],
    ),
    file(
      'b/lib.ts',
      'ts',
      [
        fn('unique', 'unique', 1),
        fn('twice1', 'twice', 5),
        fn('parseInt', 'parseInt', 9),
        fn('save', 'save', 13, 'method'),
      ],
      [],
    ),
    file('c/other.ts', 'ts', [fn('twice2', 'twice', 1)], []),
    // Python's unique() is not TypeScript's: languages never mix.
    file('p/m.py', 'python', [fn('py', 'py_caller', 1)], [{ name: 'unique', line: 2 }]),
    file(
      'g/a.go',
      'go',
      [fn('ga', 'Run', 1)],
      [
        { name: 'helper', line: 2 },
        { name: 'Exported', line: 2 },
      ],
    ),
    file('h/b.go', 'go', [fn('gb', 'helper', 1), fn('gc', 'Exported', 5)], []),
  ];
  const graph = buildCallGraph(files, createModuleResolver(files.map((f) => f.file)));
  const status = (from: string, name: string) =>
    graph.calls.find((c) => c.file === from && c.name === name);

  it('resolves a name defined once anywhere, and drops one defined twice', () => {
    expect(status('a/use.ts', 'unique')).toMatchObject({ status: 'internal', callee: 'unique' });
    expect(status('a/use.ts', 'twice')?.status).toBe('ambiguous');
    // this.save(): the only method of that name in the repository.
    expect(status('a/use.ts', 'save')).toMatchObject({ status: 'internal', callee: 'save' });
  });

  it('never matches a built-in, another language, or an unexported Go function', () => {
    expect(status('a/use.ts', 'parseInt')?.status).toBe('external');
    expect(status('p/m.py', 'unique')?.status).toBe('external');
    expect(status('g/a.go', 'helper')?.status).toBe('external');
    expect(status('g/a.go', 'Exported')).toMatchObject({ status: 'internal', callee: 'gc' });
  });
});
