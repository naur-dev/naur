// The repository's call graph (spec section 10.3), from the cached regions, calls and imports.
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import {
  buildCallGraph,
  type CallGraph,
  createModuleResolver,
  type GraphFile,
  type LangId,
} from '@naur/core';
import type { FileRegions } from './regions.ts';

/** The module path in the root go.mod ("module example.com/shop"), if there is one. */
export async function goModulePath(root: string): Promise<string | undefined> {
  try {
    const text = await readFile(join(root, 'go.mod'), 'utf8');
    return /^module\s+(\S+)/m.exec(text)?.[1];
  } catch {
    return undefined;
  }
}

/** The [package] name in a Cargo.toml's text, "-" written as "_". */
export function cratePackageName(text: string): string | undefined {
  const pkg = /^\[package\]([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? '';
  return /^\s*name\s*=\s*"([^"]+)"/m.exec(pkg)?.[1]?.replaceAll('-', '_');
}

/**
 * The Rust crates the given .rs files belong to: every Cargo.toml with a [package] in a folder
 * above one of them (a workspace root without [package] is skipped), POSIX dirs, "." for root.
 */
export async function rustCrates(
  root: string,
  rustFiles: readonly string[],
): Promise<{ dir: string; name: string }[]> {
  const dirs = new Set<string>();
  for (const f of rustFiles) {
    let d = posix.dirname(f);
    while (!dirs.has(d)) {
      dirs.add(d);
      if (d === '.') break;
      d = posix.dirname(d);
    }
  }
  const crates: { dir: string; name: string }[] = [];
  for (const dir of [...dirs].sort()) {
    try {
      const name = cratePackageName(await readFile(join(root, dir, 'Cargo.toml'), 'utf8'));
      if (name) crates.push({ dir, name });
    } catch {
      // no Cargo.toml here
    }
  }
  return crates;
}

export async function repoCallGraph(
  root: string,
  scanned: readonly { file: string; lang: LangId; isTest: boolean }[],
  extracted: ReadonlyMap<string, FileRegions>,
): Promise<CallGraph> {
  const namespaces = new Map<string, string[]>();
  for (const { file } of scanned) {
    for (const ns of extracted.get(file)?.namespaces ?? []) {
      namespaces.set(ns, [...(namespaces.get(ns) ?? []), file]);
    }
  }
  const [goModule, crates] = await Promise.all([
    goModulePath(root),
    rustCrates(
      root,
      scanned.filter((f) => f.lang === 'rust').map((f) => f.file),
    ),
  ]);
  const resolver = createModuleResolver(
    scanned.map((f) => f.file),
    { ...(goModule ? { goModule } : {}), rustCrates: crates, namespaces },
  );
  const files: GraphFile[] = scanned.map(({ file, lang, isTest }) => {
    const entry = extracted.get(file);
    return {
      file,
      lang,
      isTest,
      regions: entry?.regions ?? [],
      calls: entry?.calls ?? [],
      imports: entry?.imports ?? [],
      locals: entry?.locals ?? [],
      namespaces: entry?.namespaces ?? [],
    };
  });
  return buildCallGraph(files, resolver);
}
