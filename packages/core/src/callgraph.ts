// The call graph (spec section 10.3). For each call in each file, find the region it calls:
//   1. the same file (for a plain call, or one through this / self),
//   2. a name or qualifier imported from one of the repository's modules,
//   3. the same package (Go and Java folder, C# namespace), and glob imports.
// A call that cannot be resolved to exactly one region is dropped, never guessed.
//
// Section 10.3 also lists "globally unique names" as a last step. naur does not take it: in every
// language naur reads, a call that reaches another file's function needs an import or a
// qualifier, so an unimported bare name is a built-in (Go's max, Python's compile), a parameter,
// a callback (next, resolve) or a global — a wrong edge if matched by name. Phase 8's
// acceptance criterion is "no wrong edges"; the conflict is recorded in PROGRESS.md.
//
// Also never matched by name: a method called on an unknown receiver (items.append(x)), a name
// a parameter or local shadows, super./base. calls, and a default import's unknown export. Pure.
import type { ImportBinding, ModuleResolver } from './imports.ts';
import type { LangId, Region } from './types.ts';

/** A call in a file: the called name and what it was called on (`obj` in obj.save()). */
export interface CallSite {
  name: string;
  /**
   * The receiver or path before the name: "this", "self", "pkg", "Calc", "crate::util". "?"
   * stands for a receiver naur cannot see (a method call inside a Rust macro).
   */
  qualifier?: string;
  line: number;
}

/** A name a function binds itself (a parameter or local), which shadows same-named functions. */
export interface LocalBinding {
  name: string;
  line: number;
}

export type GraphRegion = Pick<
  Region,
  'id' | 'kind' | 'name' | 'qualifiedName' | 'startLine' | 'endLine'
>;

export interface GraphFile {
  file: string;
  lang: LangId;
  regions: readonly GraphRegion[];
  calls: readonly CallSite[];
  imports: readonly ImportBinding[];
  /** Test files call regions but are never callers for fan-in. */
  isTest: boolean;
  /** Java package or C# namespaces declared in the file (same-package resolution). */
  namespaces?: readonly string[];
  /** Parameters and locals, by line (scope.scm). */
  locals?: readonly LocalBinding[];
}

/**
 * internal: resolved to exactly one region. external: certainly not the repository's own code
 * (an external import, a local or parameter, or a name no reachable region has). ambiguous:
 * could be several things; dropped.
 */
export type CallStatus = 'internal' | 'external' | 'ambiguous';

export interface ResolvedCall {
  file: string;
  line: number;
  name: string;
  qualifier?: string;
  /** The innermost region containing the call, or undefined for top-level code. */
  caller?: string;
  status: CallStatus;
  /** The called region (internal calls). */
  callee?: string;
}

export interface CallGraph {
  calls: ResolvedCall[];
  /** Region → distinct callers outside test files (a region ID or "<file>\0top-level"). */
  callers: Map<string, Set<string>>;
  /** Regions called from a test file. */
  calledFromTests: Set<string>;
  /** Region → its internal calls, in source order. */
  callees: Map<string, ResolvedCall[]>;
  /** Region → how many of its own calls there are, and how many were decided (not ambiguous). */
  coverage: Map<string, { total: number; decided: number }>;
}

/** The name calls use for a region: a constructor is called by its class name. */
export function callNameOf(region: Pick<Region, 'kind' | 'name' | 'qualifiedName'>): string {
  if (region.kind !== 'constructor') return region.name;
  const parts = region.qualifiedName.split('.');
  return parts.length > 1 ? (parts.at(-2) as string) : region.name;
}

/** The class part of a qualified name ("Calc" in "NaurFixture.Calc.Clamp"), if any. */
function classOf(region: GraphRegion): string | undefined {
  const parts = region.qualifiedName.split('.');
  if (region.kind === 'constructor') return parts.at(-2);
  return parts.length > 1 ? parts.at(-2) : undefined;
}

const SELF = new Set(['this', 'self', 'Self', 'cls']);
/** The parent class's method, which naur cannot see: never resolved. */
const SUPER = new Set(['super', 'base']);

/** The innermost region containing a line. */
function enclosing(regions: readonly GraphRegion[], line: number): GraphRegion | undefined {
  let best: GraphRegion | undefined;
  for (const r of regions) {
    if (r.startLine <= line && line <= r.endLine) {
      if (!best || r.endLine - r.startLine < best.endLine - best.startLine) best = r;
    }
  }
  return best;
}

/**
 * Splits a callee expression into qualifier and name: `this.repo.save` → this.repo / save. A
 * whole invocation (Java captures `Util.format("(")`) loses its argument list first; quotes are
 * respected, so a parenthesis inside a string does not count.
 */
export function splitCallee(text: string): { name: string; qualifier?: string } | undefined {
  let t = text.trim();
  if (t.endsWith(')')) {
    // Forward scan: the "(" that opens the argument list closing at the very end.
    let depth = 0;
    let quote: string | undefined;
    let open = -1;
    for (let i = 0; i < t.length; i++) {
      const c = t[i] as string;
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = undefined;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '(') {
        if (depth === 0) open = i;
        depth++;
      } else if (c === ')') depth--;
    }
    if (open > 0 && depth === 0) t = t.slice(0, open);
  }
  t = t
    .replace(/\s+/g, '')
    .replace(/(::)?<[^<>]*>$/, '')
    .replace(/!$/, '')
    .replace(/\?\./g, '.');
  const m = /^(.*?)(?:\.|::|->)?([A-Za-z_$][\w$]*)$/.exec(t);
  if (!m?.[2]) return undefined;
  const qualifier = (m[1] ?? '').replace(/(\.|::|->)$/, '');
  return qualifier ? { name: m[2], qualifier } : { name: m[2] };
}

/**
 * Calls inside a Rust macro's arguments, read from the token tree's text: tree-sitter keeps
 * macro arguments as plain tokens. `x.trim()` is a method on an unknown receiver ("?"),
 * `util::parse(…)` keeps its path, and strings are blanked first.
 */
export function callsInMacroArgs(text: string, line: number): CallSite[] {
  const blanked = text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'/g, (s) =>
    s.replace(/[^\n]/g, ' '),
  );
  const calls: CallSite[] = [];
  for (const m of blanked.matchAll(
    /(?:\b(self)\s*\.\s*|(\.\s*))?\b([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)\s*(?:::<[^<>]*>)?\s*\(/g,
  )) {
    const path = m[3] as string;
    const at = line + (blanked.slice(0, m.index).match(/\n/g)?.length ?? 0);
    const parts = path.split('::');
    const name = parts.at(-1) as string;
    if (m[1]) calls.push({ name, qualifier: 'self', line: at });
    else if (m[2]) calls.push({ name, qualifier: '?', line: at });
    else if (parts.length > 1)
      calls.push({ name, qualifier: parts.slice(0, -1).join('::'), line: at });
    else calls.push({ name, line: at });
  }
  return calls;
}

/**
 * Functions each language defines itself, callable without an import. A plain call to one of
 * these names is the built-in, never a repository function found by the global step.
 */
const BUILTINS: Partial<Record<LangId, ReadonlySet<string>>> = {
  python: new Set(
    'abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip __import__'.split(
      ' ',
    ),
  ),
  go: new Set(
    'append cap clear close complex copy delete imag len make max min new panic print println real recover'.split(
      ' ',
    ),
  ),
  // TS and JS share the "js" family.
  js: new Set(
    'Array ArrayBuffer BigInt Boolean Buffer DataView Date Error EvalError Function Intl JSON Map Math Number Object Promise Proxy RangeError ReferenceError Reflect RegExp Set String Symbol SyntaxError TypeError URIError URL URLSearchParams WeakMap WeakRef WeakSet atob btoa clearInterval clearTimeout decodeURI decodeURIComponent encodeURI encodeURIComponent eval fetch isFinite isNaN parseFloat parseInt queueMicrotask require setImmediate setInterval setTimeout structuredClone'.split(
      ' ',
    ),
  ),
  rust: new Set('Box Err None Ok Some String Vec drop'.split(' ')),
};

/** The map's value for `key`, made with `make` the first time. */
function entry<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = make();
    map.set(key, value);
  }
  return value;
}

const dirOf = (file: string) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.');

export function buildCallGraph(
  files: readonly GraphFile[],
  resolveModule: ModuleResolver,
): CallGraph {
  type Candidate = { region: GraphRegion; file: GraphFile; parent?: GraphRegion };
  // Candidate callees: regions outside test files, by the name calls use, with the region they
  // are nested in (a nested function is only reachable from inside its parent).
  const byName = new Map<string, Candidate[]>();
  for (const f of files) {
    if (f.isTest) continue;
    for (const region of f.regions) {
      const parent = f.regions
        .filter(
          (p) =>
            p.id !== region.id &&
            p.startLine <= region.startLine &&
            region.endLine <= p.endLine &&
            (p.startLine < region.startLine || region.endLine < p.endLine),
        )
        .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];
      const name = callNameOf(region);
      entry(byName, name, () => []).push(
        parent ? { region, file: f, parent } : { region, file: f },
      );
    }
  }
  const namespaceFiles = new Map<string, Set<string>>();
  const dirFiles = new Map<string, Set<string>>();
  for (const f of files) {
    for (const ns of f.namespaces ?? []) {
      entry(namespaceFiles, ns, () => new Set()).add(f.file);
    }
    const key = `${f.lang}\0${dirOf(f.file)}`;
    entry(dirFiles, key, () => new Set()).add(f.file);
  }
  const moduleCache = new Map<string, Set<string> | 'external'>();
  const modulesOf = (from: GraphFile, module: string): Set<string> | 'external' => {
    const key = `${from.lang}\0${from.file}\0${module}`;
    let hit = moduleCache.get(key);
    if (hit === undefined) {
      const found = resolveModule(from.file, module, from.lang);
      hit = found === 'external' ? 'external' : new Set(found);
      moduleCache.set(key, hit);
    }
    return hit;
  };
  const EMPTY = new Set<string>();
  const packageCache = new Map<string, Set<string>>();
  const samePackage = (from: GraphFile): Set<string> => {
    let hit = packageCache.get(from.file);
    if (hit) return hit;
    if (from.lang === 'go' || from.lang === 'java')
      hit = dirFiles.get(`${from.lang}\0${dirOf(from.file)}`) ?? EMPTY;
    else if (from.lang === 'csharp') {
      hit = new Set((from.namespaces ?? []).flatMap((ns) => [...(namespaceFiles.get(ns) ?? [])]));
    } else hit = EMPTY;
    packageCache.set(from.file, hit);
    return hit;
  };
  const globCache = new Map<string, Set<string>>();
  const globFiles = (from: GraphFile): Set<string> => {
    let hit = globCache.get(from.file);
    if (hit) return hit;
    hit = new Set();
    for (const b of from.imports) {
      if (b.local !== '*') continue;
      const mods = modulesOf(from, b.module);
      if (mods !== 'external') for (const m of mods) hit.add(m);
    }
    globCache.set(from.file, hit);
    return hit;
  };

  type Pick = { status: CallStatus; callee?: string };
  /** TS and JS call each other; every other language only itself. */
  const family = (lang: LangId) => (lang === 'ts' || lang === 'js' ? 'js' : lang);
  const sameLanguage = (a: GraphFile, b: GraphFile) => family(a.lang) === family(b.lang);
  const unique = (cands: readonly { region: GraphRegion }[]): Pick =>
    cands.length === 1
      ? { status: 'internal', callee: (cands[0] as { region: GraphRegion }).region.id }
      : { status: 'ambiguous' };
  const inFiles = (name: string, filesOf: ReadonlySet<string>, cls?: string) =>
    (byName.get(name) ?? []).filter(
      (c) => filesOf.has(c.file.file) && (cls === undefined || classOf(c.region) === cls),
    );
  /**
   * What a binding names when used as a qualifier: a module (namespace imports; a named import
   * of a submodule, as in Python's from pkg import util) or a class (a named import of a class:
   * from .models import User; Java and C# class imports), whose methods only count.
   */
  const bindingTarget = (
    from: GraphFile,
    b: ImportBinding,
  ): { files: Set<string>; cls?: string } | 'external' => {
    if (b.kind === 'namespace') {
      const files = modulesOf(from, b.module);
      if (files === 'external') return 'external';
      const isClass = from.lang === 'java' || from.lang === 'csharp';
      // A Java class import (shop.util.Util) or a C# alias of a class: its class only. A C#
      // namespace alias resolves through namespaceFiles and has no class.
      const cls = isClass && !namespaceFiles.has(b.module) ? b.module.split('.').at(-1) : undefined;
      return cls ? { files, cls } : { files };
    }
    const imported = b.imported as string;
    const join = from.lang === 'rust' ? '::' : b.module.endsWith('.') ? '' : '.';
    const sub = b.module ? `${b.module}${join}${imported}` : imported;
    const subFiles = modulesOf(from, sub);
    if (subFiles !== 'external') return { files: subFiles };
    const files = modulesOf(from, b.module);
    return files === 'external' ? 'external' : { files, cls: imported };
  };
  /**
   * A parameter or local of the caller itself named `name`. One inside a region nested in the
   * caller does not count, and neither does a nested function's own name (const g = () => …).
   */
  const bindsLocally = (from: GraphFile, caller: GraphRegion | undefined, name: string) =>
    caller !== undefined &&
    (from.locals ?? []).some(
      (l) =>
        l.name === name &&
        l.line >= caller.startLine &&
        l.line <= caller.endLine &&
        !from.regions.some(
          (r) =>
            r !== caller &&
            r.startLine >= caller.startLine &&
            r.endLine <= caller.endLine &&
            (r.startLine > caller.startLine || r.endLine < caller.endLine) &&
            l.line >= r.startLine &&
            l.line <= r.endLine &&
            // A local declared on the line a nested region starts (Func<int,int> f = x => x)
            // is the caller's, unless it is that region's own name.
            (l.line > r.startLine || r.name === l.name),
        ),
    );

  function resolve(from: GraphFile, call: CallSite, caller: GraphRegion | undefined): Pick {
    const { name } = call;
    const q = call.qualifier;
    const callerClass = caller ? classOf(caller) : undefined;
    const everywhere = byName.get(name) ?? [];

    // Rust's super::f() is a module path, not a parent class: the parent module's file.
    if (from.lang === 'rust' && q === 'super') {
      const mods = modulesOf(from, 'super');
      return mods === 'external' ? { status: 'external' } : unique(inFiles(name, mods));
    }
    if (q !== undefined && (SUPER.has(q) || q === '?')) {
      return everywhere.length === 0 ? { status: 'external' } : { status: 'ambiguous' };
    }
    if (q !== undefined && SELF.has(q)) {
      // this.f() / self.f(): a method of the caller's own class, in this file.
      const own = everywhere.filter(
        (c) => c.file === from && c.region.kind === 'method' && classOf(c.region) === callerClass,
      );
      if (own.length > 0) return unique(own);
      // Rust's self::f() (split to the same qualifier as self.f()) is a function of this module.
      if (from.lang === 'rust') {
        const fns = everywhere.filter(
          (c) => c.file === from && c.region.kind === 'function' && c.parent === undefined,
        );
        if (fns.length > 0) return unique(fns);
      }
      // An inherited method, or one defined elsewhere: resolved only when the repository has
      // exactly one method of that name in this language (spec section 10.3).
      const methods = everywhere.filter(
        (c) => sameLanguage(c.file, from) && c.region.kind === 'method',
      );
      if (methods.length > 0) return unique(methods);
      return everywhere.length === 0 ? { status: 'external' } : { status: 'ambiguous' };
    }

    if (q === undefined) {
      // A parameter or local of the caller shadows any function of the same name.
      if (bindsLocally(from, caller, name)) return { status: 'external' };
      // A plain call reaches a function or a constructor. Only Java and C# call a method
      // without a receiver, and then only one of the caller's own class. A nested function is
      // reachable only from inside the function it is nested in.
      const reachable = (c: Candidate) =>
        (c.region.kind !== 'method' ||
          ((from.lang === 'java' || from.lang === 'csharp') &&
            callerClass !== undefined &&
            classOf(c.region) === callerClass)) &&
        (c.parent === undefined ||
          c.parent.kind !== 'function' ||
          (caller !== undefined &&
            c.file === from &&
            c.parent.startLine <= caller.startLine &&
            caller.endLine <= c.parent.endLine));
      // 1. The same file.
      const local = everywhere.filter((c) => c.file === from && reachable(c));
      if (local.length > 0) return unique(local);
      // 2. A name imported by name (possibly renamed: import { format as fmt }).
      const binding = from.imports.find((b) => b.kind === 'named' && b.local === name);
      if (binding) {
        // A default import's local name says nothing about the module's export: unknown.
        if (binding.imported === 'default') return { status: 'ambiguous' };
        const mods = modulesOf(from, binding.module);
        if (mods === 'external') return { status: 'external' };
        // An imported name may be a method (Java's import static C.m): no receiver rule.
        return unique(inFiles(binding.imported ?? name, mods));
      }
      // 3. The same package or namespace, then glob imports (Java a.b.*, C# using, Rust *).
      const pkg = samePackage(from);
      const inPkg = everywhere.filter((c) => pkg.has(c.file.file) && reachable(c));
      if (inPkg.length > 0) return unique(inPkg);
      const glob = globFiles(from);
      const inGlob = everywhere.filter((c) => glob.has(c.file.file) && reachable(c));
      if (inGlob.length > 0) return unique(inGlob);
      // 4. A name unique in the whole repository (spec section 10.3, the owner's decision): one
      // function of that name in the same language, outside any other function. In Java and
      // C# a bare call may also reach a method (one inherited from a parent class).
      const javaLike = from.lang === 'java' || from.lang === 'csharp';
      // A name the language itself defines (compile, max, parseInt, drop) is that built-in,
      // and a lowercase Go function is unexported: never reachable from another package.
      if (BUILTINS[family(from.lang)]?.has(name)) return { status: 'external' };
      const global = everywhere.filter(
        (c) =>
          sameLanguage(c.file, from) &&
          !(
            from.lang === 'go' &&
            /^[a-z_]/.test(name) &&
            dirOf(c.file.file) !== dirOf(from.file)
          ) &&
          (c.region.kind !== 'method' || javaLike) &&
          (c.parent === undefined || c.parent.kind !== 'function'),
      );
      if (global.length > 0) return unique(global);
      return { status: 'external' };
    }

    if (everywhere.length === 0) return { status: 'external' };

    // A qualified call. The qualifier names an imported module, namespace or class...
    const binding = from.imports.find((b) => b.local === q);
    if (binding) {
      if (binding.kind === 'named' && binding.imported === 'default')
        return { status: 'ambiguous' };
      const target = bindingTarget(from, binding);
      if (target === 'external') return { status: 'external' };
      return unique(inFiles(name, target.files, target.cls));
    }
    // ...or a class in scope (Calc.clamp, Money::new): this file, package or glob imports.
    const cls = q.split(/\.|::/).at(-1) as string;
    if (/^[A-Z]/.test(cls)) {
      const ofClass = everywhere.filter((c) => classOf(c.region) === cls);
      for (const scope of [new Set([from.file]), samePackage(from), globFiles(from)]) {
        const hits = ofClass.filter((c) => scope.has(c.file.file));
        if (hits.length > 0) return unique(hits);
      }
      // A class of that name elsewhere is not in scope without an import (it may be a global
      // or library class of the same name, such as Buffer): never matched.
      return ofClass.length > 0 ? { status: 'ambiguous' } : { status: 'external' };
    }
    // A Rust module path written out without a `use`: crate::util::f, my_crate::util::f (in
    // integration tests), or another crate's path such as std::mem::swap (external).
    if (from.lang === 'rust' && q.includes('::')) {
      const mods = modulesOf(from, q);
      return mods === 'external' ? { status: 'external' } : unique(inFiles(name, mods));
    }
    // An unknown receiver: never matched by name alone.
    return { status: 'ambiguous' };
  }

  const graph: CallGraph = {
    calls: [],
    callers: new Map(),
    calledFromTests: new Set(),
    callees: new Map(),
    coverage: new Map(),
  };
  for (const from of files) {
    for (const call of from.calls) {
      const caller = enclosing(from.regions, call.line);
      const picked = resolve(from, call, caller);
      const resolved: ResolvedCall = {
        file: from.file,
        line: call.line,
        name: call.name,
        ...(call.qualifier === undefined ? {} : { qualifier: call.qualifier }),
        ...(caller ? { caller: caller.id } : {}),
        status: picked.status,
        ...(picked.callee ? { callee: picked.callee } : {}),
      };
      graph.calls.push(resolved);
      if (caller && !from.isTest) {
        const c = graph.coverage.get(caller.id) ?? { total: 0, decided: 0 };
        c.total++;
        if (picked.status !== 'ambiguous') c.decided++;
        graph.coverage.set(caller.id, c);
      }
      // A function calling itself by name is not an edge.
      if (!picked.callee || picked.callee === caller?.id) continue;
      if (from.isTest) {
        graph.calledFromTests.add(picked.callee);
        continue;
      }
      const id = caller ? caller.id : `${from.file}\0top-level`;
      entry(graph.callers, picked.callee, () => new Set()).add(id);
      if (caller) {
        entry(graph.callees, caller.id, () => []).push(resolved);
      }
    }
  }
  for (const list of graph.callees.values()) list.sort((a, b) => a.line - b.line);
  return graph;
}
