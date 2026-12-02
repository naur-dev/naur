// Attribution when history or the working tree changes in ways that keep file content the same,
// and with working-tree states that are not plain files (review findings for Phase 3).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type AgentPatternsFile,
  attributeFiles,
  type CacheStore,
  createGitRunner,
  type GitRunner,
  loadAgentPatterns,
} from '@naur/attribution';
import type { LineLabel } from '@naur/core';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  ALICE,
  type Expected,
  FixtureRepo,
  HUMAN,
  linesOf,
  trailer,
} from '../fixtures/repos/make-repos.ts';
import agentsJson from '../packages/attribution/data/agents.json' with { type: 'json' };

// Every test here runs many git commands; where starting git is slow (Windows) and the whole
// suite runs at once, one can pass vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const work = mkdtempSync(join(tmpdir(), 'naur-history-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

let counter = 0;
const newRepo = () => new FixtureRepo(join(work, `repo-${++counter}`));

/** An in-memory cache store. */
function memoryStore(): CacheStore {
  let text: string | undefined;
  return {
    read: async () => text,
    write: async (t) => {
      text = t;
    },
  };
}

function spyRunner(root: string): GitRunner & { calls: string[][] } {
  const real = createGitRunner(root);
  const calls: string[][] = [];
  return {
    root,
    calls,
    run(args, options) {
      calls.push([...args]);
      return real.run(args, options);
    },
  };
}

const sources = (labels: readonly LineLabel[] | undefined) =>
  [...new Set((labels ?? []).map((l) => `${l.source}:${l.agent ?? l.author}`))].sort();

async function labelsOf(repo: FixtureRepo, cache: CacheStore, file: string) {
  return (await attributeFiles({ git: createGitRunner(repo.root), cache })).files.get(file);
}

describe('the cache follows history, not only content', () => {
  it('relabels a dirty file once the same content is committed with a trailer', async () => {
    const repo = newRepo();
    repo.write('base.ts', linesOf('base', 3), HUMAN);
    repo.commit(ALICE, 'Base');
    repo.write('agent.ts', linesOf('agent', 4), trailer('claude-code'));
    const cache = memoryStore();
    expect(sources(await labelsOf(repo, cache, 'agent.ts'))).toEqual(['default:human']);
    repo.commit(ALICE, 'Agent work\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
    expect(sources(await labelsOf(repo, cache, 'agent.ts'))).toEqual(['trailer:claude-code']);
  });

  it('relabels a file when an amend adds a trailer without changing content', async () => {
    const repo = newRepo();
    repo.write('b.ts', linesOf('b', 3), HUMAN);
    repo.write('other.ts', linesOf('other', 3), HUMAN);
    repo.commit(ALICE, 'plain');
    repo.write('b.ts', linesOf('b2', 3), HUMAN);
    repo.commit(ALICE, 'plain again');
    const cache = memoryStore();
    expect(sources(await labelsOf(repo, cache, 'b.ts'))).toEqual(['default:human']);
    repo.git([
      'commit',
      '--quiet',
      '--amend',
      '-m',
      'now\n\nCo-authored-by: Codex <noreply@openai.com>',
    ]);
    const spy = spyRunner(repo.root);
    const result = await attributeFiles({ git: spy, cache });
    expect(sources(result.files.get('b.ts'))).toEqual(['trailer:codex']);
    // Only the file the rewritten commit touched is blamed again.
    expect(spy.calls.filter((c) => c[0] === 'blame').map((c) => c.at(-1))).toEqual(['b.ts']);
    expect(result.stats).toEqual({ cached: 1, computed: 1 });
  });

  it('relabels files when HEAD moves to unrelated history', async () => {
    const repo = newRepo();
    repo.write('a.ts', linesOf('a', 3), HUMAN);
    repo.commit(ALICE, 'a');
    const cache = memoryStore();
    await labelsOf(repo, cache, 'a.ts');
    // Point the cache at a commit that does not exist (as after garbage collection).
    const text = (await cache.read()) as string;
    await cache.write(text.replace(/"head": "[0-9a-f]+"/, `"head": "${'f'.repeat(40)}"`));
    const spy = spyRunner(repo.root);
    const result = await attributeFiles({ git: spy, cache });
    expect(result.stats.computed).toBe(1);
  });

  it('throws the cache away when the patterns change', async () => {
    const repo = newRepo();
    repo.write('c.ts', linesOf('c', 3), trailer('codex'));
    repo.commit(ALICE, 'c\n\nCo-authored-by: Codex <noreply@openai.com>');
    const cache = memoryStore();
    expect(sources(await labelsOf(repo, cache, 'c.ts'))).toEqual(['trailer:codex']);
    const withoutCodex: AgentPatternsFile = {
      ...(agentsJson as AgentPatternsFile),
      trailers: agentsJson.trailers.filter(
        (t) => t.agent !== 'codex',
      ) as AgentPatternsFile['trailers'],
    };
    const result = await attributeFiles({
      git: createGitRunner(repo.root),
      cache,
      patterns: loadAgentPatterns(withoutCodex),
    });
    expect(result.stats.computed).toBe(1);
    expect(sources(result.files.get('c.ts'))).toEqual(['default:human']);
  });
});

describe('working-tree states', () => {
  it('keeps attribution through a staged rename', async () => {
    const repo = newRepo();
    repo.write('old.ts', linesOf('renamed', 4), trailer('claude-code'));
    repo.commit(ALICE, 'Add\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
    repo.git(['mv', 'old.ts', 'new.ts']);
    const { files } = await attributeFiles({ git: createGitRunner(repo.root) });
    expect(files.has('old.ts')).toBe(false);
    expect(sources(files.get('new.ts'))).toEqual(['trailer:claude-code']);
    expect(files.get('new.ts')).toHaveLength(4);
  });

  it('treats a file removed from the index but kept on disk as untracked', async () => {
    const repo = newRepo();
    repo.write('kept.ts', linesOf('kept', 3), trailer('codex'));
    repo.commit(ALICE, 'Add\n\nCo-authored-by: Codex <noreply@openai.com>');
    repo.git(['rm', '--quiet', '--cached', 'kept.ts']);
    const { files } = await attributeFiles({ git: createGitRunner(repo.root) });
    expect(sources(files.get('kept.ts'))).toEqual(['default:human']);
    expect(files.get('kept.ts')).toHaveLength(3);
  });

  it('skips untracked nested repositories and submodules instead of failing', async () => {
    const sub = newRepo();
    sub.write('lib.ts', linesOf('lib', 3), HUMAN);
    sub.commit(ALICE, 'lib');

    const repo = newRepo();
    repo.write('main.ts', linesOf('main', 3), HUMAN);
    repo.commit(ALICE, 'main');
    repo.git(['-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', sub.root, 'sub']);
    repo.commit(ALICE, 'Add submodule');
    writeFileSync(join(repo.root, 'sub', 'lib.ts'), 'changed inside the submodule\n');

    const nested = join(repo.root, 'nested');
    mkdirSync(nested);
    repo.git(['-C', nested, 'init', '--quiet']);
    writeFileSync(join(nested, 'n.ts'), 'nested\n');

    const { files } = await attributeFiles({ git: createGitRunner(repo.root) });
    expect([...files.keys()].sort()).toEqual(['.gitmodules', 'main.ts']);
  });

  it('labels every line of a dirty file, including ones changed since the commit', async () => {
    const repo = newRepo();
    const expected: Expected = trailer('cursor');
    repo.write('d.ts', linesOf('d', 4), expected);
    repo.commit(ALICE, 'd\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>');
    repo.replace('d.ts', 2, "  const local = compute('local');", HUMAN);
    const { files } = await attributeFiles({ git: createGitRunner(repo.root) });
    expect(files.get('d.ts')?.map((l) => l.source)).toEqual([
      'trailer',
      'default',
      'trailer',
      'trailer',
    ]);
  });
});
