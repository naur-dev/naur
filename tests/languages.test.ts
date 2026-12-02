import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  callsInMacroArgs,
  type LanguagePlugin,
  matchesAnyGlob,
  type Region,
  type RegionExtractor,
  regionId,
  splitCallee,
} from '@naur/core';
import { createCSharpExtractor, csharpPlugin, detectCsharpTestCommand } from '@naur/lang-csharp';
import { createGoExtractor, detectGoTestCommand, goPackagePatterns, goPlugin } from '@naur/lang-go';
import { createJavaExtractor, detectJavaTestCommand, javaPlugin } from '@naur/lang-java';
import { createJavaScriptExtractor, javascriptPlugin } from '@naur/lang-js';
import { createPythonExtractor, pythonPlugin } from '@naur/lang-python';
import { createRustExtractor, detectRustTestCommand, rustPlugin } from '@naur/lang-rust';
import { createTypeScriptExtractor, typescriptPlugin } from '@naur/lang-ts';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

let ts: RegionExtractor;
let js: RegionExtractor;
let python: RegionExtractor;
let rust: RegionExtractor;
let go: RegionExtractor;
let java: RegionExtractor;
let csharp: RegionExtractor;
beforeAll(async () => {
  [ts, js, python, rust, go, java, csharp] = await Promise.all([
    createTypeScriptExtractor(),
    createJavaScriptExtractor(),
    createPythonExtractor(),
    createRustExtractor(),
    createGoExtractor(),
    createJavaExtractor(),
    createCSharpExtractor(),
  ]);
});

/** Regions keyed by content hash (overloads have different bodies). */
const byBody = (regions: Region[]) => new Map(regions.map((r) => [r.contentHash, r]));

/** Asserts that every region keeps its ID when the blocks are reversed, and IDs are distinct. */
function expectStableUnderReorder(extractor: RegionExtractor, file: string, blocks: string[]) {
  const before = extractor.extract(file, blocks.join('\n\n'));
  const after = extractor.extract(file, [...blocks].reverse().join('\n\n\n'));
  expect(before.length).toBe(blocks.length);
  expect(new Set(before.map((r) => r.id)).size).toBe(before.length);
  const moved = byBody(after);
  for (const region of before) {
    expect(moved.get(region.contentHash)?.id, region.qualifiedName).toBe(region.id);
  }
}

describe('overloads get distinct, stable IDs (Phase 2 acceptance)', () => {
  it('java: method and constructor overloads keep their IDs when reordered', () => {
    const blocks = [
      'long total(int discount) {\n  long s = sum();\n  return s - discount;\n}',
      'long total(String code) {\n  int d = lookup(code);\n  return total(d);\n}',
      '<T> long total(List<T> items, int... extra) {\n  long s = items.size();\n  return s + extra.length;\n}',
    ];
    const wrap = (b: string[]) => b.map((x) => x.replace(/^/gm, '  '));
    expectStableUnderReorder(
      java,
      'src/main/java/A.java',
      wrap(blocks).map((b) => `class A {\n${b}\n}`),
    );
    const ctors = [
      'A() {\n  this.x = 0;\n  this.y = 0;\n}',
      'A(int x) {\n  this.x = x;\n  this.y = 0;\n}',
    ];
    expectStableUnderReorder(
      java,
      'A.java',
      ctors.map((b) => `class A {\n${b}\n}`),
    );
  });

  it('c#: overloads differing only by ref/out keep distinct, stable IDs', () => {
    const blocks = [
      'bool TryParse(string t, out int v)\n{\n  v = 0;\n  return int.TryParse(t, out v);\n}',
      'bool TryParse(string t, ref int v)\n{\n  var ok = int.TryParse(t, out var p);\n  return ok;\n}',
      'bool TryParse<T>(string t)\n{\n  var p = Parse<T>(t);\n  return p != null;\n}',
    ];
    expectStableUnderReorder(
      csharp,
      'A.cs',
      blocks.map((b) => `class A\n{\n${b}\n}`),
    );
  });

  it('c#: a static constructor and an instance constructor are told apart', () => {
    const blocks = [
      'static A()\n{\n  Default = new A();\n  Count = 0;\n}',
      'A()\n{\n  Items = new();\n  Count = 1;\n}',
    ];
    expectStableUnderReorder(
      csharp,
      'A.cs',
      blocks.map((b) => `class A\n{\n${b}\n}`),
    );
  });

  it('rust: the same method in different trait impls keeps its ID when impls are reordered', () => {
    const blocks = [
      'impl fmt::Display for Money {\n    fn fmt(&self, f: &mut Formatter) -> Result {\n        let c = self.0;\n        write!(f, "{}", c)\n    }\n}',
      'impl fmt::Debug for Money {\n    fn fmt(&self, f: &mut Formatter) -> Result {\n        let raw = self.0;\n        write!(f, "Money({})", raw)\n    }\n}',
      'impl From<u32> for Money {\n    fn from(v: u32) -> Self {\n        let m = Money(v);\n        m\n    }\n}',
    ];
    expectStableUnderReorder(rust, 'src/money.rs', blocks);
  });
});

describe('languages without overloads keep their Phase 1 IDs', () => {
  it.each([
    ['ts', 'src/a.ts', 'function f() {\n  const a = 1;\n  return a;\n}', 'f'],
    ['js', 'src/a.js', 'function f() {\n  const a = 1;\n  return a;\n}', 'f'],
    ['python', 'a.py', 'def f():\n    a = 1\n    return a', 'f'],
    ['go', 'a.go', 'func F() int {\n\ta := 1\n\treturn a\n}', 'F'],
  ])('%s: id is sha1(file NUL qualifiedName NUL 0)', (lang, file, source, name) => {
    const extractor = { ts, js, python, go }[lang as 'ts'] as RegionExtractor;
    const [region] = extractor.extract(file, source);
    expect(region?.id).toBe(regionId(file, name, 0));
  });
});

describe('language details', () => {
  it('go: methods are named by receiver type; repeated init() get ordinals', () => {
    const source = [
      'package p',
      'func (s *Server) Handle() {\n\ta := 1\n\tuse(a)\n}',
      'func (l *List[T]) Push(v T) {\n\tl.items = append(l.items, v)\n\tl.n++\n}',
      'func init() {\n\tregister(1)\n\tregister(2)\n}',
      'func init() {\n\tregister(3)\n\tregister(4)\n}',
    ].join('\n\n');
    const regions = go.extract('p.go', source);
    expect(regions.map((r) => [r.kind, r.qualifiedName])).toEqual([
      ['method', 'Server.Handle'],
      ['method', 'List.Push'],
      ['function', 'init'],
      ['function', 'init'],
    ]);
    expect(regions[2]?.id).toBe(regionId('p.go', 'init', 0));
    expect(regions[3]?.id).toBe(regionId('p.go', 'init', 1));
  });

  it('java: annotations belong to the span but not to the size', () => {
    const source =
      'class A {\n  @Transactional\n  @Deprecated\n  void ping() { log(); }\n\n  @Override\n  public String toString() {\n    String n = name();\n    return n;\n  }\n}';
    expect(
      java.extract('A.java', source).map((r) => [r.name, r.startLine, r.endLine, r.loc]),
    ).toEqual([['toString', 6, 10, 4]]);
  });

  it('c#: a file-scoped namespace qualifies every type in the file', () => {
    const source =
      'namespace Shop.Orders;\n\nclass Cart\n{\n  void Add()\n  {\n    Items++;\n  }\n}';
    expect(csharp.extract('Cart.cs', source).map((r) => r.qualifiedName)).toEqual([
      'Shop.Orders.Cart.Add',
    ]);
  });

  it('rust: functions inside #[cfg(test)] modules and #[test] functions are not regions', () => {
    const source = [
      'fn real() -> u32 {\n    let a = 1;\n    a + 1\n}',
      '#[cfg(test)]\nmod tests {\n    fn helper() -> u32 {\n        let a = 1;\n        a\n    }\n}',
      '#[test]\nfn check() {\n    let v = real();\n    assert_eq!(v, 2);\n}',
    ].join('\n\n');
    expect(rust.extract('src/lib.rs', source).map((r) => r.qualifiedName)).toEqual(['real']);
  });
});

const PLUGINS: [string, () => LanguagePlugin, () => RegionExtractor, string, string, string][] = [
  ['ts', typescriptPlugin, () => ts, 'a.ts', 'function f() { g(); new H(); }', 'g'],
  ['js', javascriptPlugin, () => js, 'a.js', 'function f() { g(); new H(); }', 'g'],
  ['python', pythonPlugin, () => python, 'a.py', 'def f():\n    g()', 'g'],
  ['rust', rustPlugin, () => rust, 'a.rs', 'fn f() { g(); println!("x"); }', 'g'],
  ['go', goPlugin, () => go, 'a.go', 'package p\nfunc f() { g() }', 'g'],
  ['java', javaPlugin, () => java, 'A.java', 'class A { void f() { g(); new H(); } }', 'g'],
  ['csharp', csharpPlugin, () => csharp, 'A.cs', 'class A { void F() { g(); new H(); } }', 'g'],
];

describe.each(PLUGINS)('%s plugin', (id, plugin, extractor, file, source, callee) => {
  it('has a call query that compiles and finds calls', () => {
    const captures = extractor().captures(file, source, plugin().callQuery);
    // The called name as naur reads it (Java captures the whole invocation, g()).
    const names = captures.filter((c) => c.name === 'callee').map((c) => splitCallee(c.text)?.name);
    expect(names).toContain(callee);
  });

  it('declares its id and at least one extension and test glob', () => {
    expect(plugin().id).toBe(id);
    expect(plugin().extensions.length).toBeGreaterThan(0);
    expect(plugin().testFileGlobs.length).toBeGreaterThan(0);
  });
});

describe('Rust calls inside macros', () => {
  it('finds calls in macro arguments, where tests assert (assert_eq!(f(x), y))', async () => {
    const { createRustExtractor } = await import('@naur/lang-rust');
    const extractor = await createRustExtractor();
    const source = [
      'fn t() {',
      '    assert_eq!(clamp(5, 1, 10), 5);',
      '    assert!(naur_fixture::total(&[1]) == 1);',
      '    println!("{}", x);',
      '}',
    ].join('\n');
    const captures = extractor.captures('tests/t.rs', source, rustPlugin().callQuery);
    // tree-sitter keeps macro arguments as tokens: the calls are read from their text.
    const calls = captures
      .filter((c) => c.name === 'macro.args')
      .flatMap((c) => callsInMacroArgs(c.text, c.line));
    expect(calls).toEqual([
      { name: 'clamp', line: 2 },
      { name: 'total', qualifier: 'naur_fixture', line: 3 },
    ]);
    // A name not followed by an argument list is not a call; strings are not read.
    expect(calls.map((c) => c.name)).not.toContain('x');
    // Macros are captured apart: format!() must never resolve to a function called format.
    const callees = captures.filter((c) => c.name === 'callee').map((c) => c.text);
    expect(callees).not.toContain('assert_eq');
    expect(captures.filter((c) => c.name === 'macro').map((c) => c.text)).toEqual([
      'assert_eq',
      'assert',
      'println',
    ]);
  });
});

describe('test-file globs (spec section 7)', () => {
  it.each([
    [rustPlugin, 'tests/integration.rs', true],
    [rustPlugin, 'src/lib.rs', false],
    [goPlugin, 'pkg/server_test.go', true],
    [goPlugin, 'pkg/server.go', false],
    [javaPlugin, 'src/test/java/com/x/AppTest.java', true],
    [javaPlugin, 'src/main/java/com/x/UserTest.java', true],
    [javaPlugin, 'src/main/java/com/x/App.java', false],
    [csharpPlugin, 'Shop/CartTests.cs', true],
    [csharpPlugin, 'Shop.Tests/Helpers.cs', true],
    [csharpPlugin, 'Shop/Cart.cs', false],
  ])('%#: %s -> %s', (plugin, path, expected) => {
    expect(matchesAnyGlob(path, plugin().testFileGlobs)).toBe(expected);
  });
});

describe('test runner detection (spec section 7)', () => {
  let dir = '';
  const project = (files: string[]) => {
    dir = mkdtempSync(join(tmpdir(), 'naur-detect-'));
    for (const f of files) {
      if (f.endsWith('/')) mkdirSync(join(dir, f), { recursive: true });
      else writeFileSync(join(dir, f), '');
    }
    return dir;
  };
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('rust: Cargo.toml -> cargo test', async () => {
    expect(await detectRustTestCommand(project(['Cargo.toml']))).toEqual({
      runner: 'cargo',
      cwd: dir,
      argv: ['cargo', 'test'],
    });
    expect(await detectRustTestCommand(project([]))).toBeNull();
  });

  it('go: go.mod -> go test -json, related tests by package', async () => {
    const command = await detectGoTestCommand(project(['go.mod']));
    expect(command?.argv).toEqual(['go', 'test', '-json', './...']);
    expect(command?.relatedArgv?.(['pkg/a.go', 'pkg/b.go', 'main.go'])).toEqual([
      'go',
      'test',
      '-json',
      './...',
      './pkg/...',
    ]);
    expect(await detectGoTestCommand(project([]))).toBeNull();
  });

  it('go: package patterns use POSIX paths', () => {
    expect(goPackagePatterns(['internal\\db\\x.go'])).toEqual(['./internal/db/...']);
  });

  it.each([
    [['pom.xml'], 'maven', ['mvn', '-q', 'test']],
    [['build.gradle'], 'gradle', ['gradle', 'test']],
    [['build.gradle.kts'], 'gradle', ['gradle', 'test']],
    [['settings.gradle'], 'gradle', ['gradle', 'test']],
    [['pom.xml', 'build.gradle'], 'maven', ['mvn', '-q', 'test']],
  ])('java: %j -> %s', async (files, runner, argv) => {
    const command = await detectJavaTestCommand(project(files));
    expect(command).toEqual({ runner, cwd: dir, argv });
  });

  it('java: nothing without a build file', async () => {
    expect(await detectJavaTestCommand(project(['src/']))).toBeNull();
  });

  it.each([['Shop.sln'], ['Shop.slnx'], ['Shop.csproj']])('c#: %s -> dotnet test', async (file) => {
    expect((await detectCsharpTestCommand(project([file])))?.argv).toEqual([
      'dotnet',
      'test',
      '--logger',
      'trx',
    ]);
  });

  it('c#: nothing without a solution or project, or when the folder is missing', async () => {
    expect(await detectCsharpTestCommand(project(['README.md']))).toBeNull();
    expect(await detectCsharpTestCommand(join(dir, 'missing'))).toBeNull();
  });
});

describe('review fixes: IDs stay distinct and stable (Phase 2 review)', () => {
  it('java: C-style array parameters are part of the signature', () => {
    const blocks = [
      'void g(int a) {\n  use(a);\n  done();\n}',
      'void g(int a[]) {\n  use(a[0]);\n  done();\n}',
    ];
    expectStableUnderReorder(
      java,
      'A.java',
      blocks.map((b) => `class A {\n${b}\n}`),
    );
  });

  it('java: generic overloads that differ only by bounds keep their IDs', () => {
    const blocks = [
      '<T extends Comparable<T>> void gen(T t) {\n  sort(t);\n  done();\n}',
      '<T> void gen(T t) {\n  keep(t);\n  done();\n}',
    ];
    expectStableUnderReorder(
      java,
      'A.java',
      blocks.map((b) => `class A {\n${b}\n}`),
    );
  });

  it('java: a constructor and a method named like the class never share an ID', () => {
    const blocks = [
      'A(int x) {\n  this.x = x;\n  init();\n}',
      'void A(int x) {\n  this.y = x;\n  reset();\n}',
    ];
    expectStableUnderReorder(
      java,
      'A.java',
      blocks.map((b) => `class A {\n${b}\n}`),
    );
  });

  it('java: methods in different enum constants are named by the constant', () => {
    const constant = (name: string, op: string) =>
      `enum Op {\n  ${name} {\n    int apply(int a, int b) {\n      int r = a ${op} b;\n      return r;\n    }\n  };\n}`;
    const regions = java.extract(
      'Op.java',
      [constant('PLUS', '+'), constant('MINUS', '-')].join('\n'),
    );
    expect(regions.map((r) => r.qualifiedName)).toEqual(['Op.PLUS.apply', 'Op.MINUS.apply']);
    expectStableUnderReorder(java, 'Op.java', [constant('PLUS', '+'), constant('MINUS', '-')]);
  });

  it('java: methods of anonymous classes are named by the variable that holds them', () => {
    const source =
      'class A {\n  Runnable r1 = new Runnable() {\n    public void run() {\n      a();\n      b();\n    }\n  };\n  Runnable r2 = new Runnable() {\n    public void run() {\n      c();\n      d();\n    }\n  };\n}';
    expect(java.extract('A.java', source).map((r) => r.qualifiedName)).toEqual([
      'A.r1.run',
      'A.r2.run',
    ]);
  });

  it('c#: explicit interface implementations keep distinct, stable IDs', () => {
    const blocks = [
      'void IFoo.Bar()\n{\n  Log("foo");\n  Count++;\n}',
      'void IBar.Bar()\n{\n  Log("bar");\n  Count--;\n}',
      'public void Bar()\n{\n  Log("own");\n  Count = 0;\n}',
    ];
    expectStableUnderReorder(
      csharp,
      'Impl.cs',
      blocks.map((b) => `class Impl\n{\n${b}\n}`),
    );
  });

  it('c#: attributes and comments between them are not counted in size', () => {
    const source =
      'class A\n{\n  [Obsolete]\n  // another comment\n  [Conditional("DEBUG")]\n  void Attr()\n  {\n    a();\n    b();\n  }\n}';
    expect(csharp.extract('A.cs', source).map((r) => [r.startLine, r.endLine, r.loc])).toEqual([
      [3, 10, 5],
    ]);
  });

  it('rust: attributes and comments before a function are not counted in size', () => {
    const source = '#[inline]\n// doc\n#[must_use]\nfn f() -> u32 {\n    let a = 1;\n    a\n}';
    expect(rust.extract('a.rs', source).map((r) => [r.startLine, r.endLine, r.loc])).toEqual([
      [1, 7, 4],
    ]);
  });

  it('rust: impls for references and boxed trait objects get clean names', () => {
    const source = [
      "impl<'a> Tr for &'a mut Foo {\n    fn a(&self) {\n        x();\n        y();\n    }\n}",
      'impl Tr for (u8, u8) {\n    fn b(&self) {\n        x();\n        y();\n    }\n}',
      'impl Tr for dyn Shape {\n    fn c(&self) {\n        x();\n        y();\n    }\n}',
    ].join('\n\n');
    expect(rust.extract('a.rs', source).map((r) => r.qualifiedName)).toEqual([
      'Foo.a',
      'tuple.b',
      'Shape.c',
    ]);
  });

  it('rust: code compiled only for tests is excluded however the cfg is written', () => {
    const helper = 'fn helper() -> u32 {\n        let x = 1;\n        x + 1\n    }';
    const source = [
      `#[cfg(all(test, unix))]\nmod a {\n    ${helper}\n}`,
      `mod b {\n    #![cfg(test)]\n    ${helper}\n}`,
      `#[cfg(test)]\nimpl Foo {\n    ${helper}\n}`,
      `#[cfg(any(test, feature = "x"))]\nmod kept {\n    ${helper}\n}`,
    ].join('\n\n');
    expect(rust.extract('src/lib.rs', source).map((r) => r.qualifiedName)).toEqual(['kept.helper']);
    expect(rust.extract('src/lib.rs', `#![cfg(test)]\n\n${helper}`)).toEqual([]);
  });

  it.each([
    [
      'rust',
      'src/a.rs',
      [
        'fn one() -> u32 {\n    let a = 1;\n    a\n}',
        'fn two() -> u32 {\n    let b = 2;\n    b\n}',
      ],
    ],
    [
      'go',
      'a.go',
      [
        'func One() int {\n\ta := 1\n\treturn a\n}',
        'func (s *S) Two() int {\n\tb := 2\n\treturn b\n}',
      ],
    ],
    [
      'java',
      'A.java',
      [
        'class A {\n  int one() {\n    int a = 1;\n    return a;\n  }\n}',
        'class B {\n  int two() {\n    int b = 2;\n    return b;\n  }\n}',
      ],
    ],
    [
      'csharp',
      'A.cs',
      [
        'class A\n{\n  int One()\n  {\n    return 1;\n  }\n}',
        'class B\n{\n  int Two()\n  {\n    return 2;\n  }\n}',
      ],
    ],
  ])('%s: plain functions keep their IDs when moved within the file', (lang, file, blocks) => {
    const extractor = { rust, go, java, csharp }[lang as 'rust'] as RegionExtractor;
    expectStableUnderReorder(extractor, file, blocks);
  });
});
