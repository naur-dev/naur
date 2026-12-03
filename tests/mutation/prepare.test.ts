// Phase 7 acceptance (spec section 22), with real test runners on fixture projects in all seven
// languages (fixtures/mutation/<lang>):
//   - at least one killed mutant is produced per tested region;
//   - the user's working tree is byte-identical before and after prepare (a hash of every file);
//   - no mutated source text appears anywhere on disk after prepare (the repository, .git,
//     naur's cache, the data folder and naur's temp folders are searched).
// A missing toolchain skips its language, unless NAUR_REQUIRE_TOOLCHAINS=1 (CI), which fails.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { LangId, LanguagePlugin, RegionExtractor } from '@naur/core';
import { applyMutation, findMutations, findProgram, type RegionMutants } from '@naur/drills';
import { createCSharpExtractor, csharpPlugin } from '@naur/lang-csharp';
import { createGoExtractor, goPlugin } from '@naur/lang-go';
import { createJavaExtractor, javaPlugin } from '@naur/lang-java';
import { createJavaScriptExtractor, javascriptPlugin } from '@naur/lang-js';
import { createPythonExtractor, pythonPlugin } from '@naur/lang-python';
import { createRustExtractor, rustPlugin } from '@naur/lang-rust';
import { createTypeScriptExtractor, typescriptPlugin } from '@naur/lang-ts';
import { createProgram, exitCodeFor } from 'naur-cli';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const repoRoot = resolve(import.meta.dirname, '../..');
const require = process.env.NAUR_REQUIRE_TOOLCHAINS === '1';
const temp = realpathSync(tmpdir());
const work = mkdtempSync(join(temp, 'naur-mut-'));
const home = join(work, 'home');
const started = Date.now();

interface Fixture {
  lang: LangId;
  /** The source file with the two functions. */
  source: string;
  /** The tested functions (default clamp and total). */
  functions?: string[];
  plugin: () => LanguagePlugin;
  create: () => Promise<RegionExtractor>;
  /** Checks that the toolchain is installed; returns why not, or undefined. */
  missing: () => Promise<string | undefined>;
}

const runs = (program: string, ...args: string[]) =>
  spawnSync(program, args, { encoding: 'utf8', shell: process.platform === 'win32' }).status === 0;
const tool =
  (program: string, ...args: string[]) =>
  async () =>
    (await findProgram(program, process.env)) && runs(program, ...args)
      ? undefined
      : `${program} is not installed or does not run`;
const python = process.platform === 'win32' ? 'python' : 'python3';

const FIXTURES: Fixture[] = [
  {
    lang: 'ts',
    source: 'src/calc.ts',
    // Two source files, so two jobs run at once; and a vitest.config.ts (see the fixture).
    functions: ['addtax', 'clamp', 'total'],
    plugin: typescriptPlugin,
    create: createTypeScriptExtractor,
    missing: async () => undefined,
  },
  {
    lang: 'js',
    source: 'src/calc.js',
    plugin: javascriptPlugin,
    create: createJavaScriptExtractor,
    missing: async () => undefined,
  },
  {
    lang: 'python',
    source: 'calc.py',
    plugin: pythonPlugin,
    create: createPythonExtractor,
    missing: tool(python, '-m', 'pytest', '--version'),
  },
  {
    lang: 'rust',
    source: 'src/lib.rs',
    plugin: rustPlugin,
    create: createRustExtractor,
    missing: tool('cargo', '--version'),
  },
  {
    lang: 'go',
    source: 'calc.go',
    plugin: goPlugin,
    create: createGoExtractor,
    missing: tool('go', 'version'),
  },
  {
    lang: 'java',
    source: 'src/main/java/calc/Calc.java',
    plugin: javaPlugin,
    create: createJavaExtractor,
    missing: tool('mvn', '--version'),
  },
  {
    lang: 'csharp',
    source: 'Calc.cs',
    plugin: csharpPlugin,
    create: createCSharpExtractor,
    missing: tool('dotnet', '--version'),
  },
];

beforeAll(() => {
  mkdirSync(home, { recursive: true });
  // Toolchain caches stay where they are: test runs are offline (rule 4) and need the
  // dependencies already downloaded there (Maven, NuGet, Go, Cargo).
  const realHome = homedir();
  const keep = (name: string, value: string | undefined) => {
    if (value) vi.stubEnv(name, value);
  };
  keep('NUGET_PACKAGES', process.env.NUGET_PACKAGES ?? join(realHome, '.nuget', 'packages'));
  keep(
    'MAVEN_OPTS',
    `${process.env.MAVEN_OPTS ?? ''} -Dmaven.repo.local=${join(realHome, '.m2', 'repository')}`.trim(),
  );
  // The .NET test host keeps run artifacts under local application data, which is redirected.
  keep('VSTEST_ARTIFACTS_BASE_DIRECTORY', home);
  keep('CARGO_HOME', process.env.CARGO_HOME ?? join(realHome, '.cargo'));
  keep('RUSTUP_HOME', process.env.RUSTUP_HOME ?? join(realHome, '.rustup'));
  const goEnv = spawnSync('go', ['env', 'GOCACHE', 'GOMODCACHE', 'GOPATH'], { encoding: 'utf8' });
  if (goEnv.status === 0) {
    const [gocache, gomodcache, gopath] = goEnv.stdout.trim().split(/\r?\n/);
    keep('GOCACHE', gocache);
    keep('GOMODCACHE', gomodcache);
    keep('GOPATH', gopath);
  }
  // Agent logs and personal data go to a temporary home: the user's are never read.
  for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_DATA_HOME']) {
    vi.stubEnv(name, home);
  }
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, '.claude'));
  vi.stubEnv('CODEX_HOME', join(home, '.codex'));
  vi.stubEnv('COPILOT_HOME', join(home, '.copilot'));
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(work, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-C', cwd, '-c', 'user.email=me@example.com', '-c', 'user.name=Me', ...args],
    {
      encoding: 'utf8',
    },
  );

/** A git repository with the fixture, committed as agent-written (a Claude trailer). */
function makeRepo(lang: LangId): string {
  const root = join(work, lang);
  cpSync(join(repoRoot, 'fixtures', 'mutation', lang), root, { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'node_modules/\ntarget/\nbin/\nobj/\n__pycache__/\n');
  git(root, 'init', '--quiet');
  git(root, 'add', '-A');
  git(
    root,
    'commit',
    '--quiet',
    '-m',
    'Add calc\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
  );
  if (lang === 'ts' || lang === 'js') {
    // The project's installed dependencies (vitest), as after `npm install`.
    symlinkSync(join(repoRoot, 'node_modules'), join(root, 'node_modules'), 'junction');
  }
  return root;
}

/** sha256 of every file in the working tree; links are recorded, never followed. */
function hashTree(root: string): Map<string, string> {
  const hashes = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      const rel = path.slice(root.length + 1);
      if (rel === '.git' || rel === '.naur') continue;
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) hashes.set(rel, `link:${readlinkSync(path)}`);
      else if (stat.isDirectory()) walk(path);
      else hashes.set(rel, createHash('sha256').update(readFileSync(path)).digest('hex'));
    }
  };
  walk(root);
  return hashes;
}

/**
 * Files under `dir` (links not followed) whose bytes contain `needle`. With `since`, only
 * files written at or after that time: in the shared OS temp folder, older files belong to
 * other programs.
 */
function filesContaining(dir: string, needle: string, since?: number): string[] {
  const found: string[] = [];
  const bytes = Buffer.from(needle, 'utf8');
  const walk = (d: string) => {
    let entries: string[];
    try {
      entries = readdirSync(d);
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(d, entry);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(path);
      else if (since !== undefined && stat.mtimeMs < since) continue;
      else if (readFileSync(path).includes(bytes)) found.push(path);
    }
  };
  walk(dir);
  return found;
}

async function naur(args: string[]) {
  let stdout = '';
  let stderr = '';
  try {
    await createProgram({
      cwd: work,
      stdout: (t) => (stdout += t),
      stderr: (t) => (stderr += t),
      env: process.env,
    }).parseAsync(['node', 'naur', ...args]);
    return { stdout, stderr, exitCode: 0 };
  } catch (error) {
    return { stdout, stderr: `${stderr}${String(error)}`, exitCode: exitCodeFor(error) };
  }
}

describe.each(FIXTURES)('naur prepare on the $lang fixture', (fixture) => {
  it('kills a mutant in every tested region, leaves the tree byte-identical and no mutant on disk', async () => {
    const missing = await fixture.missing();
    if (missing) {
      if (require) throw new Error(`NAUR_REQUIRE_TOOLCHAINS=1 but ${missing}`);
      console.warn(`skipping ${fixture.lang}: ${missing}`);
      return;
    }
    const root = makeRepo(fixture.lang);
    const before = hashTree(root);
    const statusBefore = git(root, 'status', '--porcelain', '--untracked-files=all');
    // The installed dependencies behind the node_modules link: nothing may be written there.
    const dependencies = join(repoRoot, 'node_modules');
    const dependenciesBefore = readdirSync(dependencies).sort();

    const run = await naur(['prepare', '--json', '--jobs', '2', '--repo', root]);
    expect(run.exitCode, run.stderr).toBe(0);
    const summary = JSON.parse(run.stdout) as {
      outcomes: { qualifiedName: string; status: string; killed: number }[];
    };

    // Every function is tested, and each has at least one killed mutant.
    expect(
      summary.outcomes.map((o) => o.qualifiedName.toLowerCase().split('.').at(-1)).sort(),
    ).toEqual(fixture.functions ?? ['clamp', 'total']);
    for (const o of summary.outcomes) {
      expect(o.status, `${o.qualifiedName}: ${JSON.stringify(o)}`).toBe('verified');
      expect(o.killed).toBeGreaterThan(0);
    }

    // Byte-identical working tree (naur writes only .naur/, outside this check), and nothing
    // new in the linked dependencies (Vite's .vite-temp went to the worktree).
    expect(hashTree(root)).toEqual(before);
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).toBe(statusBefore);
    expect(readdirSync(dependencies).sort()).toEqual(dependenciesBefore);
    // No worktree is left, in git's records or on disk.
    expect(git(root, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
    const leftovers = readdirSync(temp).filter(
      (name) => name.startsWith('naur-wt-') && lstatSync(join(temp, name)).mtimeMs >= started,
    );
    expect(leftovers).toEqual([]);

    // Rebuild every tried mutant in memory and search the disk for its changed lines.
    const extractor = await fixture.create();
    const plugin = fixture.plugin();
    const cacheDir = join(root, '.naur', 'cache', 'mutants');
    const needles = new Set<string>();
    let receivedValues = 0;
    for (const file of readdirSync(cacheDir)) {
      const entry = JSON.parse(readFileSync(join(cacheDir, file), 'utf8')) as RegionMutants;
      for (const m of entry.mutants) receivedValues += Object.keys(m.received ?? {}).length;
      const source = readFileSync(join(root, entry.file), 'utf8');
      const region = extractor.extract(entry.file, source).find((r) => r.id === entry.regionId);
      expect(region).toBeDefined();
      if (!region) continue;
      const mutations = findMutations({ extractor, plugin, file: entry.file, source, region });
      for (const record of entry.mutants) {
        const mutation = mutations.find((m) => m.id === record.id);
        expect(mutation, record.id).toBeDefined();
        if (!mutation) continue;
        // The changed line with the lines around it, as written in the mutant: text that exists
        // only where the mutant was written. (A single line such as "return 0;" also appears in
        // unrelated files, git's sample hooks for one.)
        const mutant = applyMutation(source, mutation).split('\n');
        const window = mutant
          .slice(Math.max(0, mutation.startLine - 2), mutation.endLine + 1)
          .join('\n');
        if (!source.includes(window)) needles.add(window);
      }
    }
    expect(needles.size).toBeGreaterThan(0);
    // Phase 8: vitest and pytest print what a failing call returned; killed mutants record it as
    // a decoy for predict-output drills (section 10.2).
    if (['ts', 'js', 'python'].includes(fixture.lang)) {
      expect(receivedValues, 'received values for predict-output decoys').toBeGreaterThan(0);
    }
    // Every file in the repository (with .git and .naur) and the data folder's home, and every
    // file in the OS temp folder written since this test started (worktrees, runner caches such
    // as jest_*, go-build or .vite-temp, report files).
    const searched: [string, number | undefined][] = [
      [root, undefined],
      [home, undefined],
      ...readdirSync(temp)
        .map((n) => join(temp, n))
        .filter((p) => p !== work && lstatSync(p).mtimeMs >= started)
        .map((p): [string, number] => [p, started]),
    ];
    for (const needle of needles) {
      for (const [dir, since] of searched) {
        const hits = filesContaining(dir, needle, since);
        expect(hits, `found on disk in ${hits.join(', ')}:\n${needle}`).toEqual([]);
      }
    }
    expect(existsSync(join(root, '.naur', 'cache', 'mutants'))).toBe(true);
  });
});
