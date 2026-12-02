// Imports per language, for call resolution (spec section 10.3: "same module first, then
// imported modules"). Each language's queries/imports.scm captures import statements; this file
// reads their text into bindings, and resolves module names to the repository's files. Pure:
// the file list and the Go module path are passed in.
import { posix } from 'node:path';
import type { LangId } from './types.ts';

/**
 * A name an import brings into a file.
 *   named      import { f as g } from './m'; from m import f; use crate::m::f; import static C.f
 *   namespace  import * as m; import m; Go's package name; Java's imported class; C# using
 * `local` is the name the file uses ("*" for a glob import whose names are used bare).
 */
export interface ImportBinding {
  local: string;
  /** The name in the module (named imports). */
  imported?: string;
  kind: 'named' | 'namespace';
  /** The module as written: "./m", "pkg.mod", "example.com/x/util", "crate::a", "a.b.C". */
  module: string;
}

function jsImports(text: string): ImportBinding[] {
  const t = text.replace(/\s+/g, ' ').trim();
  const out: ImportBinding[] = [];
  const from = /^import (?:type )?(.+?) from ['"]([^'"]+)['"]/.exec(t);
  if (from) {
    const [, clause = '', module = ''] = from;
    const braces = /\{([^}]*)\}/.exec(clause);
    const outside = clause
      .replace(/\{[^}]*\}/, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of outside) {
      const ns = /^\* as (\w+)$/.exec(part);
      if (ns) out.push({ local: ns[1] as string, kind: 'namespace', module });
      else if (/^[\w$]+$/.test(part))
        out.push({ local: part, imported: 'default', kind: 'named', module });
    }
    for (const spec of (braces?.[1] ?? '').split(',').map((s) => s.trim().replace(/^type /, ''))) {
      const m = /^([\w$]+)(?: as ([\w$]+))?$/.exec(spec);
      if (m)
        out.push({
          local: (m[2] ?? m[1]) as string,
          imported: m[1] as string,
          kind: 'named',
          module,
        });
    }
    return out;
  }
  const req = /(?:const|let|var) (\{[^}]*\}|[\w$]+) = require\( ?['"]([^'"]+)['"] ?\)/.exec(t);
  if (req) {
    const [, target = '', module = ''] = req;
    if (target.startsWith('{')) {
      for (const spec of target
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim())) {
        const m = /^([\w$]+)(?: ?: ?([\w$]+))?$/.exec(spec);
        if (m)
          out.push({
            local: (m[2] ?? m[1]) as string,
            imported: m[1] as string,
            kind: 'named',
            module,
          });
      }
    } else {
      out.push({ local: target, kind: 'namespace', module });
    }
  }
  return out;
}

function pythonImports(text: string): ImportBinding[] {
  const t = text
    .replace(/\\\r?\n/g, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const out: ImportBinding[] = [];
  const from = /^from (\S+) import (.+)$/.exec(t);
  if (from) {
    const [, module = '', names = ''] = from;
    for (const spec of names.split(',').map((s) => s.trim())) {
      const m = /^(\w+)(?: as (\w+))?$/.exec(spec);
      if (m)
        out.push({
          local: (m[2] ?? m[1]) as string,
          imported: m[1] as string,
          kind: 'named',
          module,
        });
      else if (spec === '*') out.push({ local: '*', kind: 'namespace', module });
    }
    return out;
  }
  const plain = /^import (.+)$/.exec(t);
  for (const spec of (plain?.[1] ?? '').split(',').map((s) => s.trim())) {
    const m = /^([\w.]+)(?: as (\w+))?$/.exec(spec);
    if (m) out.push({ local: (m[2] ?? m[1]) as string, kind: 'namespace', module: m[1] as string });
  }
  return out;
}

function goImports(text: string): ImportBinding[] {
  const m = /^(?:(\w+|\.|_)\s+)?"([^"]+)"$/.exec(text.trim());
  if (!m) return [];
  const [, alias, module = ''] = m;
  if (alias === '_') return [];
  const last =
    module
      .split('/')
      .filter((s) => !/^v\d+$/.test(s))
      .at(-1) ?? module;
  return [{ local: alias === '.' ? '*' : (alias ?? last), kind: 'namespace', module }];
}

function rustImports(text: string): ImportBinding[] {
  // mod util; — a child module the file calls through (util::f()).
  const mod = /^(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;$/.exec(text.trim());
  if (mod) return [{ local: mod[1] as string, kind: 'namespace', module: `self::${mod[1]}` }];
  // Spaces are kept around "as" (so a name like "basic" is never read as an alias) and removed
  // everywhere else.
  const t = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^pub(\([^)]*\))?\s+/, '')
    .replace(/^use\s+/, '')
    .replace(/\s*;$/, '')
    .replace(/\s*(::|,|\{|\})\s*/g, '$1');
  const out: ImportBinding[] = [];
  const add = (path: string) => {
    const alias = /^(.*) as (\w+)$/.exec(path);
    const full = alias ? (alias[1] as string) : path;
    const parts = full.split('::');
    const last = parts.at(-1) as string;
    const module = parts.slice(0, -1).join('::');
    if (last === '*') out.push({ local: '*', kind: 'namespace', module });
    else if (last === 'self') {
      out.push({ local: alias?.[2] ?? (parts.at(-2) as string), kind: 'namespace', module });
    } else out.push({ local: alias?.[2] ?? last, imported: last, kind: 'named', module });
  };
  const group = /^(.*)::\{(.*)\}$/.exec(t);
  if (group) {
    for (const item of (group[2] as string).split(',').filter(Boolean)) add(`${group[1]}::${item}`);
  } else if (t) add(t);
  return out;
}

function javaImports(text: string): ImportBinding[] {
  const m = /^import\s+(static\s+)?([\w.]+?)(\.\*)?\s*;/.exec(text.trim());
  if (!m) return [];
  const [, isStatic, path = '', glob] = m;
  const parts = path.split('.');
  const last = parts.at(-1) as string;
  if (glob) return [{ local: '*', kind: 'namespace', module: path }];
  if (isStatic) {
    return [{ local: last, imported: last, kind: 'named', module: parts.slice(0, -1).join('.') }];
  }
  return [{ local: last, kind: 'namespace', module: path }];
}

function csharpImports(text: string): ImportBinding[] {
  const m = /^(?:global\s+)?using\s+(?:static\s+)?(?:(\w+)\s*=\s*)?([\w.]+)\s*;/.exec(text.trim());
  if (!m) return [];
  const [, alias, module = ''] = m;
  return [{ local: alias ?? '*', kind: 'namespace', module }];
}

/** The bindings an import statement creates (empty for anything it does not understand). */
export function parseImport(lang: LangId, text: string): ImportBinding[] {
  switch (lang) {
    case 'ts':
    case 'js':
      return jsImports(text);
    case 'python':
      return pythonImports(text);
    case 'go':
      return goImports(text);
    case 'rust':
      return rustImports(text);
    case 'java':
      return javaImports(text);
    case 'csharp':
      return csharpImports(text);
  }
}

/** Finds the repository files of a module, or "external" when it is not in the repository. */
export type ModuleResolver = (
  fromFile: string,
  module: string,
  lang: LangId,
) => string[] | 'external';

const JS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/**
 * Module resolution over a fixed list of repo-relative POSIX files.
 *   ts/js   relative specifiers ("./m", "../m.js" for m.ts, folders with index.*); others external
 *   python  relative (".m", "..pkg.m") and absolute dotted names, from the root or src/
 *   go      import paths under the go.mod module path → that folder's .go files
 *   rust    crate::, self::, super:: paths → src/a/b.rs or src/a/b/mod.rs
 *   java    a.b.C → any file ending /a/b/C.java; a.b → the files of that folder
 *   csharp  namespaces → the files declaring them (`namespaces` per file)
 */
export function createModuleResolver(
  files: readonly string[],
  options: {
    goModule?: string;
    /**
     * The Rust crates: each Cargo.toml's folder ("." for the root) and its [package] name, "-"
     * written as "_". crate:: means the crate a file belongs to (its nearest Cargo.toml); a
     * crate's name (in integration tests, or from another workspace crate) means that crate.
     */
    rustCrates?: readonly { dir: string; name: string }[];
    namespaces?: ReadonlyMap<string, readonly string[]>;
  } = {},
): ModuleResolver {
  const set = new Set(files);
  const first = (candidates: string[]) => {
    const hit = candidates.find((c) => set.has(c));
    return hit ? [hit] : undefined;
  };
  // Indexes, so a lookup does not scan every file.
  const goDirs = new Map<string, string[]>();
  const javaByClass = new Map<string, string[]>();
  const javaDirs = new Map<string, string[]>();
  for (const f of files) {
    const dir = posix.dirname(f);
    if (f.endsWith('.go') && !f.endsWith('_test.go'))
      goDirs.set(dir, [...(goDirs.get(dir) ?? []), f]);
    if (f.endsWith('.java')) {
      const cls = posix.basename(f, '.java');
      javaByClass.set(cls, [...(javaByClass.get(cls) ?? []), f]);
      javaDirs.set(dir, [...(javaDirs.get(dir) ?? []), f]);
    }
  }
  const crates = [...(options.rustCrates ?? [])].sort((a, b) => b.dir.length - a.dir.length);
  const crateOf = (file: string) =>
    crates.find((c) => c.dir === '.' || c.dir === '' || file.startsWith(`${c.dir}/`));
  const srcOf = (dir: string) => (dir === '.' || dir === '' ? 'src' : `${dir}/src`);
  /** A crate root (lib.rs, main.rs, tests/x.rs, src/bin/x.rs…) or mod.rs owns its own folder. */
  const ownsFolder = (file: string) =>
    /(^|\/)(mod|lib|main)\.rs$/.test(file) ||
    /(^|\/)(tests|examples|benches|bin)\/[^/]+\.rs$/.test(file);

  return (fromFile, module, lang) => {
    const dir = posix.dirname(fromFile);
    switch (lang) {
      case 'ts':
      case 'js': {
        if (!module.startsWith('.')) return 'external';
        const base = posix.normalize(posix.join(dir, module));
        const stem = base.replace(/\.(m|c)?js$/, '');
        return (
          first([
            base,
            ...JS_EXTENSIONS.map((e) => stem + e),
            ...JS_EXTENSIONS.map((e) => `${base}/index${e}`),
          ]) ?? 'external'
        );
      }
      case 'python': {
        const dots = /^\.*/.exec(module)?.[0].length ?? 0;
        const rest = module.slice(dots).split('.').filter(Boolean).join('/');
        const bases =
          dots > 0 ? [posix.join(dir, ...Array<string>(dots - 1).fill('..'))] : ['', 'src'];
        for (const b of bases) {
          const p = posix.normalize(posix.join(b, rest || '.'));
          const hit = first([`${p}.py`, `${p}/__init__.py`]);
          if (hit) return hit;
        }
        return 'external';
      }
      case 'go': {
        const mod = options.goModule;
        if (!mod || (module !== mod && !module.startsWith(`${mod}/`))) return 'external';
        const rel = module === mod ? '.' : module.slice(mod.length + 1);
        return goDirs.get(rel) ?? 'external';
      }
      case 'rust': {
        const parts = module.split('::').filter(Boolean);
        const head = parts[0];
        let base: string;
        const named = crates.find((c) => c.name === head);
        if (head === 'crate') base = srcOf(crateOf(fromFile)?.dir ?? '.');
        else if (named) base = srcOf(named.dir);
        else if (head === 'self' || head === 'super') {
          // A file's own module folder: src/a.rs and src/a/mod.rs both own src/a/.
          const own = ownsFolder(fromFile) ? dir : `${dir}/${posix.basename(fromFile, '.rs')}`;
          base = head === 'super' ? posix.dirname(own) : own;
        } else return 'external';
        const segs = parts.slice(1);
        if (segs.length === 0) {
          return (
            first([`${base}/lib.rs`, `${base}/main.rs`, `${base}.rs`, `${base}/mod.rs`]) ??
            'external'
          );
        }
        const p = posix.join(base, ...segs);
        return first([`${p}.rs`, `${p}/mod.rs`]) ?? 'external';
      }
      case 'java': {
        const path = module.split('.').join('/');
        const cls = (javaByClass.get(path.split('/').at(-1) as string) ?? []).filter(
          (f) => f === `${path}.java` || f.endsWith(`/${path}.java`),
        );
        if (cls.length > 0) return cls;
        const pkg = [...javaDirs].flatMap(([d, fs]) =>
          d === path || d.endsWith(`/${path}`) ? fs : [],
        );
        return pkg.length > 0 ? pkg : 'external';
      }
      case 'csharp': {
        const declared = options.namespaces?.get(module) ?? [];
        return declared.length > 0 ? [...declared] : 'external';
      }
    }
  };
}

/** The source of everything that turns an import statement into bindings: for cache keys. */
export const IMPORT_LOGIC = [
  jsImports,
  pythonImports,
  goImports,
  rustImports,
  javaImports,
  csharpImports,
  parseImport,
].join('\n');
