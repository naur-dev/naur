import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Guards the repository layout (spec section 19) and the CLAUDE.md rules that
// can be checked statically.
const root = resolve(import.meta.dirname, '..');

const LIBRARIES = [
  'core',
  'attribution',
  'lang-ts',
  'lang-js',
  'lang-python',
  'lang-rust',
  'lang-go',
  'lang-java',
  'lang-csharp',
  'drills',
  'ai',
  'report',
];
const PACKAGE_DIRS = [
  ...LIBRARIES.map((name) => `packages/${name}`),
  'packages/cli',
  'integrations/claude-code-plugin',
  'integrations/github-action',
  'integrations/vscode',
];

interface Manifest {
  name: string;
  version: string;
  type?: string;
  bin?: Record<string, string>;
  private?: boolean;
  license?: string;
  engines?: { node?: string };
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const manifestOf = (dir: string) => readJson<Manifest>(join(root, dir, 'package.json'));

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));

describe('workspace layout (spec section 19)', () => {
  it.each(PACKAGE_DIRS)('%s exists with package.json, tsconfig.json and src/index.ts', (dir) => {
    for (const file of ['package.json', 'tsconfig.json', 'src/index.ts']) {
      expect(existsSync(join(root, dir, file)), `${dir}/${file}`).toBe(true);
    }
  });

  it('has no package that the spec does not list', () => {
    const found = ['packages', 'integrations'].flatMap((group) =>
      readdirSync(join(root, group)).map((name) => `${group}/${name}`),
    );
    expect(found.sort()).toEqual([...PACKAGE_DIRS].sort());
  });

  it('names libraries @naur/<dir> and the CLI "naur-cli" (its command is "naur")', () => {
    for (const name of LIBRARIES) expect(manifestOf(`packages/${name}`).name).toBe(`@naur/${name}`);
    expect(manifestOf('packages/cli').name).toBe('naur-cli');
    expect(manifestOf('packages/cli').bin).toEqual({ naur: './dist/bin/naur.mjs' });
  });

  it('releases every package together with one version (spec section 23)', () => {
    const versions = new Set(PACKAGE_DIRS.map((dir) => manifestOf(dir).version));
    expect(versions.size).toBe(1);
  });

  it('references every package from the root tsconfig', () => {
    const refs = readJson<{ references: { path: string }[] }>(
      join(root, 'tsconfig.json'),
    ).references;
    expect(refs.map((r) => r.path)).toEqual(expect.arrayContaining(PACKAGE_DIRS));
  });
});

describe('package rules (CLAUDE.md)', () => {
  it.each(PACKAGE_DIRS.filter((dir) => !manifestOf(dir).private))(
    '%s publishes the root MIT LICENSE and a README',
    (dir) => {
      const rootLicense = readFileSync(join(root, 'LICENSE'), 'utf8');
      expect(readFileSync(join(root, dir, 'LICENSE'), 'utf8')).toBe(rootLicense);
      expect(existsSync(join(root, dir, 'README.md')), `${dir}/README.md`).toBe(true);
    },
  );

  it.each(PACKAGE_DIRS)('%s is an MIT ES module for Node 22+', (dir) => {
    const m = manifestOf(dir);
    expect(m.type).toBe('module');
    expect(m.license).toBe('MIT');
    expect(m.engines?.node).toBe('>=22');
  });

  it.each(PACKAGE_DIRS)('%s extends the strict base tsconfig', (dir) => {
    const tsconfig = readJson<{ extends?: string }>(join(root, dir, 'tsconfig.json'));
    expect(tsconfig.extends).toBe('../../tsconfig.base.json');
  });

  it('keeps the base tsconfig strict', () => {
    const base = readJson<{ compilerOptions: Record<string, unknown> }>(
      join(root, 'tsconfig.base.json'),
    ).compilerOptions;
    expect(base.strict).toBe(true);
    expect(base.noUncheckedIndexedAccess).toBe(true);
    expect(base.module).toBe('NodeNext');
  });

  it.each(PACKAGE_DIRS)('%s has no default exports and no "any"', (dir) => {
    for (const file of sourceFiles(join(root, dir, 'src'))) {
      const text = readFileSync(file, 'utf8');
      // A default export is a statement at the start of a line, not words in a comment.
      expect(text, file).not.toMatch(/^\s*export\s+default\b/m);
      expect(text, file).not.toMatch(/:\s*any\b|<any>|as\s+any\b/);
    }
  });
});

describe('no native dependencies (CLAUDE.md rule 7)', () => {
  // The one allowed exception: @resvg/resvg-js, and only as an optional dependency (spec 15.5).
  const ALLOWED_OPTIONAL_NATIVE = new Set(['@resvg/resvg-js']);

  // Node-style lookup from a package's real location. pnpm links each package
  // into node_modules/.pnpm, so resolving from the symlink would miss its deps.
  const packageDir = (name: string, from: string): string | undefined => {
    for (let dir = from; ; dir = dirname(dir)) {
      const candidate = join(dir, 'node_modules', name);
      if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
      if (dirname(dir) === dir) return undefined;
    }
  };

  const isNative = (dir: string): boolean => {
    const m = readJson<{ gypfile?: boolean; scripts?: Record<string, string> }>(
      join(dir, 'package.json'),
    );
    if (m.gypfile || existsSync(join(dir, 'binding.gyp'))) return true;
    if (m.scripts?.install || m.scripts?.preinstall || m.scripts?.postinstall) return true;
    return readdirSync(dir, { recursive: true, encoding: 'utf8' }).some(
      (f) => f.endsWith('.node') && !f.includes('node_modules'),
    );
  };

  /** Walks the runtime dependency tree; returns native packages and unresolved required deps. */
  const scan = (start: string, manifest: Manifest) => {
    interface Item {
      name: string;
      from: string;
      optional: boolean;
      /** Inside the allowed optional package: its per-platform binaries are allowed too. */
      inAllowed: boolean;
    }
    const edges = (m: Manifest, from: string, inAllowed: boolean): Item[] => [
      ...Object.keys(m.dependencies ?? {}).map((name) => ({
        name,
        from,
        optional: false,
        inAllowed,
      })),
      ...Object.keys(m.optionalDependencies ?? {}).map((name) => ({
        name,
        from,
        optional: true,
        inAllowed,
      })),
    ];
    const seen = new Set<string>();
    const native: string[] = [];
    const unresolved: string[] = [];
    const queue = edges(manifest, start, false);
    let visited = 0;
    for (let item = queue.shift(); item; item = queue.shift()) {
      const found = packageDir(item.name, item.from);
      if (!found) {
        if (!item.optional) unresolved.push(item.name);
        continue;
      }
      if (seen.has(found)) continue;
      seen.add(found);
      visited++;
      const allowed = item.inAllowed || (item.optional && ALLOWED_OPTIONAL_NATIVE.has(item.name));
      if (!allowed && isNative(found)) native.push(item.name);
      queue.push(...edges(readJson<Manifest>(join(found, 'package.json')), found, allowed));
    }
    return { native, unresolved, visited };
  };

  it.each(PACKAGE_DIRS)('%s ships no native module at runtime', (dir) => {
    const result = scan(realpathSync(join(root, dir)), manifestOf(dir));
    expect(result.unresolved).toEqual([]);
    expect(result.native).toEqual([]);
  });

  it('actually walks dependency trees (the CLI depends on commander)', () => {
    expect(
      scan(realpathSync(join(root, 'packages/cli')), manifestOf('packages/cli')).visited,
    ).toBeGreaterThan(0);
  });

  it('detects native modules and unresolved dependencies', () => {
    const fake = mkdtempSync(join(tmpdir(), 'naur-native-'));
    try {
      const pkg = join(fake, 'node_modules', 'fake-native');
      mkdirSync(pkg, { recursive: true });
      writeFileSync(join(pkg, 'package.json'), '{"name":"fake-native","version":"1.0.0"}');
      writeFileSync(join(pkg, 'binding.node'), '');
      const result = scan(fake, {
        name: 'x',
        version: '0.0.0',
        dependencies: { 'fake-native': '1.0.0', 'missing-dep': '1.0.0' },
        optionalDependencies: { 'missing-optional': '1.0.0' },
      });
      expect(result.native).toEqual(['fake-native']);
      expect(result.unresolved).toEqual(['missing-dep']);
      // The allowed optional package may bring its own per-platform binary, nothing more.
      const resvg = join(fake, 'node_modules', '@resvg', 'resvg-js');
      const platform = join(fake, 'node_modules', '@resvg', 'resvg-js-test-platform');
      mkdirSync(resvg, { recursive: true });
      mkdirSync(platform, { recursive: true });
      writeFileSync(
        join(resvg, 'package.json'),
        '{"name":"@resvg/resvg-js","version":"2.6.2","optionalDependencies":{"@resvg/resvg-js-test-platform":"2.6.2"}}',
      );
      writeFileSync(
        join(platform, 'package.json'),
        '{"name":"@resvg/resvg-js-test-platform","version":"2.6.2"}',
      );
      writeFileSync(join(platform, 'resvg.node'), '');
      const optional = {
        name: 'x',
        version: '0',
        optionalDependencies: { '@resvg/resvg-js': '2' },
      };
      expect(scan(fake, optional).native).toEqual([]);
      // As a required dependency it is not allowed.
      const required = { name: 'x', version: '0', dependencies: { '@resvg/resvg-js': '2' } };
      expect(scan(fake, required).native).toEqual(['@resvg/resvg-js-test-platform']);
    } finally {
      rmSync(fake, { recursive: true, force: true });
    }
  });

  it('allows @resvg/resvg-js only as an optional dependency', () => {
    for (const dir of PACKAGE_DIRS) {
      expect(manifestOf(dir).dependencies ?? {}, dir).not.toHaveProperty('@resvg/resvg-js');
    }
  });
});
