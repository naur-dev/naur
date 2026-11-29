// Phase 3 acceptance (spec section 22):
// 1. On the fixture repos, line labels match the ground truth for 100% of trailer and manual cases.
// 2. A second run on an unchanged repo reads only the cache (verified with a spy).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  attributeFiles,
  attributeRegions,
  type CacheStore,
  createGitRunner,
  fileCacheStore,
  type GitRunner,
  readMarks,
} from '@naur/attribution';
import type { LineLabel } from '@naur/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type FixtureRepo, makeAttributionRepo } from '../fixtures/repos/make-repos.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-attribution-'));
let repo: FixtureRepo;

beforeAll(() => {
  repo = makeAttributionRepo(join(work, 'repo'));
}, 60_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** A GitRunner that records the git subcommand of every call. */
function spyRunner(root: string): GitRunner & { calls: string[] } {
  const real = createGitRunner(root);
  const calls: string[] = [];
  return {
    root,
    calls,
    run(args, options) {
      calls.push(args[0] as string);
      return real.run(args, options);
    },
  };
}

/** A cache store that counts reads and writes. */
function spyStore(inner: CacheStore): CacheStore & { reads: number; writes: number } {
  const store = {
    reads: 0,
    writes: 0,
    async read() {
      store.reads++;
      return inner.read();
    },
    async write(text: string) {
      store.writes++;
      return inner.write(text);
    },
  };
  return store;
}

const strip = (labels: readonly LineLabel[]) => labels.map(({ line: _line, ...rest }) => rest);

describe('attribution on the fixture repository', () => {
  it('matches the ground truth for every line of every file', async () => {
    const git = createGitRunner(repo.root);
    const { files } = await attributeFiles({ git, marks: await readMarks(repo.root) });
    const truth = repo.truth();
    const mismatches: string[] = [];
    let checked = 0;
    for (const [file, expected] of truth) {
      const actual = files.get(file);
      expect(actual, file).toBeDefined();
      expect(actual?.map((l) => l.line)).toEqual(expected.map((_, i) => i + 1));
      strip(actual ?? []).forEach((label, i) => {
        checked++;
        if (JSON.stringify(label) !== JSON.stringify(expected[i])) {
          mismatches.push(
            `${file}:${i + 1} got ${JSON.stringify(label)} want ${JSON.stringify(expected[i])}`,
          );
        }
      });
    }
    expect(mismatches).toEqual([]);
    expect(checked).toBeGreaterThan(140);
  });

  it('covers every trailer, bot-author and manual case', () => {
    const seen = new Set<string>();
    for (const labels of repo.truth().values()) {
      for (const l of labels) seen.add(`${l.source}:${l.agent ?? l.author}`);
    }
    expect([...seen].sort()).toEqual(
      [
        'bot-author:copilot',
        'bot-author:cursor',
        'bot-author:devin',
        'bot-author:jules',
        'default:human',
        'manual:claude-code',
        'manual:codex',
        'manual:human',
        'manual:opencode',
        'manual:unknown-agent',
        'trailer:claude-code',
        'trailer:codex',
        'trailer:copilot',
        'trailer:cursor',
      ].sort(),
    );
  });

  it('gives a mixed region when a human edits agent code', async () => {
    const git = createGitRunner(repo.root);
    const { files } = await attributeFiles({ git, files: ['src/mixed.ts', 'src/claude.ts'] });
    const [mixed] = attributeRegions(
      [{ id: 'mixed', startLine: 1, endLine: 10 }],
      files.get('src/mixed.ts') ?? [],
      'x\n'.repeat(10),
    );
    expect(mixed).toEqual({
      regionId: 'mixed',
      agentShare: 0.9,
      state: 'agent',
      confidence: 'medium',
      agents: ['claude-code'],
    });
    // claude.ts: 8 agent lines, then a 5-line human function.
    const [whole, followUp] = attributeRegions(
      [
        { id: 'whole', startLine: 1, endLine: 13 },
        { id: 'followUp', startLine: 9, endLine: 13 },
      ],
      files.get('src/claude.ts') ?? [],
      'x\n'.repeat(13),
    );
    expect(whole?.state).toBe('mixed');
    expect(whole?.agentShare).toBeCloseTo(8 / 13);
    expect(followUp).toMatchObject({
      state: 'human',
      agentShare: 0,
      confidence: 'low',
      agents: [],
    });
  });

  it('ignores trailers and bot authors when those sources are turned off', async () => {
    const git = createGitRunner(repo.root);
    const { files } = await attributeFiles({
      git,
      files: ['src/claude.ts', 'src/devin.ts'],
      sources: ['manual', 'bot-authors'],
    });
    expect(files.get('src/claude.ts')?.every((l) => l.source === 'default')).toBe(true);
    expect(files.get('src/devin.ts')?.every((l) => l.source === 'bot-author')).toBe(true);
  });
});

describe('the attribution cache', () => {
  it('a second run on an unchanged repo reads only the cache', async () => {
    const store = spyStore(fileCacheStore(repo.root));
    const marks = await readMarks(repo.root);

    const first = spyRunner(repo.root);
    const run1 = await attributeFiles({ git: first, marks, cache: store });
    expect(first.calls).toContain('blame');
    expect(first.calls).toContain('log');
    expect(run1.stats.computed).toBe(run1.files.size);
    expect(store.writes).toBe(1);

    const second = spyRunner(repo.root);
    const run2 = await attributeFiles({ git: second, marks, cache: store });
    // Only listing calls: no blame, no log, no file content read through git.
    expect(second.calls.filter((c) => c === 'blame' || c === 'log')).toEqual([]);
    expect(new Set(second.calls)).toEqual(
      new Set(['ls-files', 'rev-parse', 'ls-tree', 'status', 'hash-object']),
    );
    expect(run2.stats).toEqual({ cached: run1.files.size, computed: 0 });
    expect(store.writes).toBe(1);
    expect(run2.files).toEqual(run1.files);
  });

  it('re-blames only the file that changed, and marks apply without a re-blame', async () => {
    const store = spyStore(fileCacheStore(repo.root));
    await attributeFiles({ git: createGitRunner(repo.root), cache: store });

    writeFileSync(join(repo.root, 'src', 'devin.ts'), 'export const changed = 1;\n');
    const third = spyRunner(repo.root);
    const run3 = await attributeFiles({
      git: third,
      cache: store,
      marks: [{ path: 'src/claude.ts', author: 'human' }],
    });
    expect(third.calls.filter((c) => c === 'blame')).toHaveLength(1);
    expect(run3.stats.computed).toBe(1);
    expect(run3.files.get('src/devin.ts')?.map((l) => l.source)).toEqual(['default']);
    expect(run3.files.get('src/claude.ts')?.every((l) => l.source === 'manual')).toBe(true);
    repo.git(['checkout', '--', 'src/devin.ts']);
  });

  it('rebuilds a corrupt cache instead of failing', async () => {
    const store = fileCacheStore(repo.root);
    await store.write('{ not json');
    const runner = spyRunner(repo.root);
    const result = await attributeFiles({ git: runner, cache: store });
    expect(runner.calls).toContain('blame');
    expect(result.stats.cached).toBe(0);
  });
});
