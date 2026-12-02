// Phase 8 acceptance: call graph precision of at least 95% on fixtures, with no wrong edges;
// unresolved calls are dropped, not guessed (spec sections 10.3 and 22).
//
// fixtures/callgraph/<lang>/ are small multi-file projects. expected.json labels every call
// site by hand: the region it calls, or "drop" when it must not become an edge (a library
// call, or one that cannot be resolved to exactly one region). The projects hold the traps
// that make name matching wrong: a library method sharing a name with one of ours, the same
// name in two modules, renamed and namespace imports, calls on unknown receivers, and the
// shapes that fooled earlier versions: shadowing parameters and locals, super and base calls,
// default imports, globals named like our classes, builtins, nested functions, relative
// subpackage imports, calls inside Rust macros, mod.rs and super:: paths.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { type LangId, matchesAnyGlob } from '@naur/core';
import { describe, expect, it } from 'vitest';
import { repoCallGraph } from './callgraph.ts';
import { LANGUAGES, languageOf } from './languages.ts';
import { extractAll } from './regions.ts';

const fixtures = resolve(import.meta.dirname, '../../../../fixtures/callgraph');
const ALL = Object.keys(LANGUAGES) as LangId[];

function listFiles(dir: string, root = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listFiles(path, root);
    return [relative(root, path).split(sep).join('/')];
  });
}

describe.each(readdirSync(fixtures))('call graph: %s fixture', (lang) => {
  it('makes no wrong edges, drops what it cannot resolve, and keeps precision ≥ 95%', async () => {
    const root = join(fixtures, lang);
    const expected = JSON.parse(readFileSync(join(root, 'expected.json'), 'utf8')) as {
      calls: Record<string, string>;
    };
    const scanned = listFiles(root).flatMap((file) => {
      const l = languageOf(file, ALL);
      return l
        ? [{ file, lang: l, isTest: matchesAnyGlob(file, LANGUAGES[l].plugin.testFileGlobs) }]
        : [];
    });
    const extracted = await extractAll({ root, files: scanned, minRegionLoc: 1, useCache: false });
    const graph = await repoCallGraph(root, scanned, extracted);
    const label = new Map<string, string>();
    for (const [file, entry] of extracted) {
      for (const r of entry.regions) label.set(r.id, `${r.qualifiedName}@${file}`);
    }
    // A second call of the same name on one line is keyed "…:name#2", so none is hidden.
    const actual = new Map<string, string>();
    for (const call of graph.calls) {
      const base = `${call.file}:${call.line}:${call.name}`;
      let key = base;
      for (let n = 2; actual.has(key); n++) key = `${base}#${n}`;
      actual.set(key, call.callee ? (label.get(call.callee) ?? '?') : 'drop');
    }

    // Every call site is labelled, and nothing labelled is missing.
    expect([...actual.keys()].sort()).toEqual(Object.keys(expected.calls).sort());
    const edges = [...actual].filter(([, target]) => target !== 'drop');
    const wrong = edges.filter(([key, target]) => expected.calls[key] !== target);
    expect(wrong, 'wrong edges').toEqual([]);
    const precision = edges.length === 0 ? 1 : (edges.length - wrong.length) / edges.length;
    expect(precision).toBeGreaterThanOrEqual(0.95);
    // Calls labelled "drop" are external or ambiguous: never an edge.
    for (const [key, target] of Object.entries(expected.calls)) {
      if (target === 'drop') expect(actual.get(key), key).toBe('drop');
    }
    // Recall is not a criterion, but every expected edge here is found.
    const expectedEdges = Object.values(expected.calls).filter((t) => t !== 'drop').length;
    expect(edges.length).toBe(expectedEdges);
  });
});
