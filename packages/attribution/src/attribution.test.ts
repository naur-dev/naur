import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LineLabel } from '@naur/core';
import { afterAll, describe, expect, it } from 'vitest';
import agentsJson from '../data/agents.json' with { type: 'json' };
import { fileCacheStore, parseCache, stringifyCache } from './cache.ts';
import { UNCOMMITTED } from './git/blame.ts';
import { applyMarks, labelFromBlame, labelUncommitted } from './label.ts';
import {
  addMark,
  isRepoRelativePath,
  type Mark,
  MarksError,
  markLookup,
  parseMarks,
  readMarks,
  removeMark,
  stringifyMarks,
  writeMarks,
} from './marks.ts';
import { attributeRegion, attributeRegions } from './regions.ts';
import { agentForCommit, loadAgentPatterns } from './trailers.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-attr-unit-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('agent patterns (spec section 6.4)', () => {
  const patterns = loadAgentPatterns();
  const commit = (message: string, authorEmail = 'dev@example.com', authorName = 'Dev') => ({
    message,
    authorEmail,
    authorName,
  });

  it('recognises each tool by trailer, case-insensitively', () => {
    const cases: [string, string][] = [
      ['Co-Authored-By: Claude <noreply@anthropic.com>', 'claude-code'],
      ['co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>', 'claude-code'],
      ['🤖 Generated with [Claude Code](https://claude.com/claude-code)', 'claude-code'],
      ['Co-authored-by: Codex <noreply@openai.com>', 'codex'],
      ['Co-authored-by: GitHub Copilot <copilot@github.com>', 'copilot'],
      ['Co-authored-by: Cursor Agent <cursoragent@cursor.com>', 'cursor'],
    ];
    for (const [trailer, agent] of cases) {
      expect(agentForCommit(patterns, commit(`Fix\n\n${trailer}`)), trailer).toEqual({
        agent,
        source: 'trailer',
      });
    }
  });

  it('ignores trailers that are not at the start of a line, and plain human commits', () => {
    expect(
      agentForCommit(patterns, commit('Drop Co-Authored-By: Claude <noreply@anthropic.com>')),
    ).toBeUndefined();
    expect(
      agentForCommit(patterns, commit('Fix bug\n\nCo-authored-by: Bob <bob@example.com>')),
    ).toBeUndefined();
  });

  it('does not take a human co-author or user for an agent because of their e-mail', () => {
    for (const trailer of [
      'Co-authored-by: Jane <jane.cursor@example.com>',
      'Co-authored-by: Max <max@codex-labs.example>',
      'Co-authored-by: Ana <123+mycopilot@users.noreply.github.com>',
      'Co-authored-by: Claudette <claudette@example.com>',
      'Co-authored-by: Claude Shannon <claude@example.com>',
    ]) {
      expect(agentForCommit(patterns, commit(`Fix\n\n${trailer}`)), trailer).toBeUndefined();
    }
    for (const email of [
      '123+mycopilot@users.noreply.github.com',
      'copilot@github.com.example.com',
      'not-cursoragent@cursor.com',
    ]) {
      expect(agentForCommit(patterns, commit('Fix', email)), email).toBeUndefined();
    }
  });

  it('accepts indented trailers and mixed-case bot e-mails', () => {
    expect(
      agentForCommit(patterns, commit('Fix\n\n  Co-authored-by: Codex <noreply@openai.com>')),
    ).toEqual({ agent: 'codex', source: 'trailer' });
    expect(agentForCommit(patterns, commit('Fix', 'CursorAgent@Cursor.com'))).toEqual({
      agent: 'cursor',
      source: 'bot-author',
    });
    expect(agentForCommit(patterns, commit('Fix', 'copilot@github.com'))?.agent).toBe('copilot');
  });

  it('recognises bot authors before trailers', () => {
    const cases: [string, string, string][] = [
      ['copilot-swe-agent[bot]', '198982749+Copilot@users.noreply.github.com', 'copilot'],
      ['Cursor Agent', 'cursoragent@cursor.com', 'cursor'],
      [
        'devin-ai-integration[bot]',
        '158243242+devin-ai-integration[bot]@users.noreply.github.com',
        'devin',
      ],
      ['google-labs-jules[bot]', 'google-labs-jules[bot]@users.noreply.github.com', 'jules'],
    ];
    for (const [name, email, agent] of cases) {
      const c = commit('Work\n\nCo-Authored-By: Claude <noreply@anthropic.com>', email, name);
      expect(agentForCommit(patterns, c), name).toEqual({ agent, source: 'bot-author' });
    }
  });

  it('can turn trailers or bot authors off', () => {
    const c = commit(
      'x\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
      'cursoragent@cursor.com',
    );
    expect(agentForCommit(patterns, c, { trailers: true, botAuthors: false })?.agent).toBe(
      'claude-code',
    );
    expect(agentForCommit(patterns, c, { trailers: false, botAuthors: false })).toBeUndefined();
  });

  it('records a source for every pattern and rejects invalid pattern files', () => {
    for (const entry of [...agentsJson.trailers, ...agentsJson.botAuthors])
      expect(entry.source).not.toBe('');
    expect(() =>
      loadAgentPatterns({
        ...agentsJson,
        trailers: [{ agent: 'codex', pattern: '(', source: 'x' }],
      }),
    ).toThrow(/regular expression/);
    expect(() =>
      loadAgentPatterns({ ...agentsJson, trailers: [{ agent: 'gpt', pattern: 'x', source: 'x' }] }),
    ).toThrow();
    expect(loadAgentPatterns().fingerprint).toBe(patterns.fingerprint);
  });
});

describe('manual marks (.naur/marks.toml)', () => {
  it('validates paths', () => {
    expect(isRepoRelativePath('src/a.ts')).toBe(true);
    expect(isRepoRelativePath('src/')).toBe(true);
    for (const bad of ['', '/abs', 'C:/x', 'a\\b', '../x', 'a/../b', 'a//b', './a']) {
      expect(isRepoRelativePath(bad), bad).toBe(false);
    }
  });

  it('round-trips and writes deterministic, sorted TOML', async () => {
    const marks: Mark[] = [
      { path: 'src/b.ts', author: 'human' },
      { path: 'src/a.ts', lines: [10, 24], author: 'agent', agent: 'codex' },
      { path: 'gen/', author: 'agent' },
    ];
    const text = stringifyMarks(marks);
    expect(text).toBe(stringifyMarks([...marks].reverse()));
    expect(text).toContain('schema_version = 1');
    expect(text).toContain('lines = "10-24"');
    expect(parseMarks(text)).toEqual([
      { path: 'gen/', author: 'agent', agent: 'unknown-agent' },
      { path: 'src/a.ts', lines: [10, 24], author: 'agent', agent: 'codex' },
      { path: 'src/b.ts', author: 'human' },
    ]);
    expect(stringifyMarks([])).toBe(
      '# Manual attribution marks for naur. Commit this file to share corrections.\n# Edit with `naur mark` and `naur unmark`.\n\nschema_version = 1\n',
    );

    const root = join(work, 'marks-repo');
    expect(await readMarks(root)).toEqual([]);
    await writeMarks(root, marks);
    expect(readFileSync(join(root, '.naur', 'marks.toml'), 'utf8')).toBe(text);
    expect(await readMarks(root)).toEqual(parseMarks(text));
  });

  it('rejects invalid marks files with MarksError', () => {
    const bad = [
      'schema_version = 1\n[[marks]]\npath = "../x"\nauthor = "agent"\n',
      'schema_version = 1\n[[marks]]\npath = "a.ts"\nauthor = "robot"\n',
      'schema_version = 1\n[[marks]]\npath = "a.ts"\nlines = "5-2"\nauthor = "human"\n',
      'schema_version = 1\n[[marks]]\npath = "a.ts"\nlines = "0-2"\nauthor = "human"\n',
      'schema_version = 1\n[[marks]]\npath = "src/"\nlines = "1-2"\nauthor = "human"\n',
      'schema_version = 1\n[[marks]]\npath = "a.ts"\nauthor = "human"\nagent = "codex"\n',
      'schema_version = 2\n',
      'not toml [',
    ];
    for (const text of bad) expect(() => parseMarks(text), text).toThrow(MarksError);
  });

  it('adds marks: whole files replace, ranges cut overlapping ranges', () => {
    let marks = addMark([], { path: 'a.ts', lines: [1, 10], author: 'agent', agent: 'codex' });
    marks = addMark(marks, { path: 'a.ts', lines: [4, 6], author: 'human' });
    expect(marks).toEqual([
      { path: 'a.ts', lines: [1, 3], author: 'agent', agent: 'codex' },
      { path: 'a.ts', lines: [4, 6], author: 'human' },
      { path: 'a.ts', lines: [7, 10], author: 'agent', agent: 'codex' },
    ]);
    marks = addMark(marks, { path: 'a.ts', author: 'agent' });
    expect(marks).toEqual([{ path: 'a.ts', author: 'agent', agent: 'unknown-agent' }]);
    marks = addMark(marks, { path: 'a.ts', lines: [2, 2], author: 'human' });
    expect(marks).toHaveLength(2);
    expect(() => addMark([], { path: '../a.ts', author: 'human' })).toThrow(MarksError);
  });

  it('removes marks: whole paths, folders, and lines of ranges or whole files', () => {
    const marks: Mark[] = [
      { path: 'a.ts', lines: [1, 10], author: 'human' },
      { path: 'b.ts', author: 'agent', agent: 'codex' },
      { path: 'gen/', author: 'agent', agent: 'codex' },
      { path: 'gen/x.ts', author: 'human' },
    ];
    expect(removeMark(marks, 'a.ts', [3, 4]).marks.filter((m) => m.path === 'a.ts')).toEqual([
      { path: 'a.ts', lines: [1, 2], author: 'human' },
      { path: 'a.ts', lines: [5, 10], author: 'human' },
    ]);
    expect(removeMark(marks, 'b.ts', [1, 1], 3).marks.filter((m) => m.path === 'b.ts')).toEqual([
      { path: 'b.ts', lines: [2, 3], author: 'agent', agent: 'codex' },
    ]);
    expect(() => removeMark(marks, 'b.ts', [1, 1])).toThrow(/line count/);
    expect(removeMark(marks, 'gen/').marks.map((m) => m.path)).toEqual(['a.ts', 'b.ts']);
    expect(removeMark(marks, 'zzz.ts')).toEqual({ marks, changed: false });
    expect(removeMark(marks, 'b.ts').changed).toBe(true);
  });

  it('applies the most specific mark: range, then file, then deepest folder', () => {
    const marks: Mark[] = [
      { path: 'gen/', author: 'agent', agent: 'codex' },
      { path: 'gen/sub/', author: 'agent', agent: 'opencode' },
      { path: 'gen/sub/f.ts', lines: [2, 2], author: 'human' },
    ];
    const lookup = markLookup(marks, 'gen/sub/f.ts');
    expect(lookup(1)?.agent).toBe('opencode');
    expect(lookup(2)?.author).toBe('human');
    expect(markLookup(marks, 'gen/a.ts')(1)?.agent).toBe('codex');
    expect(markLookup(marks, 'generated.ts')(1)).toBeUndefined();
  });
});

describe('line labels', () => {
  it('labels blame lines from commit agents; uncommitted lines are default human', () => {
    const sha = 'a'.repeat(40);
    const blame = [
      { line: 1, commit: sha, authorName: '', authorEmail: '', authorTime: 0, committerTime: 0 },
      {
        line: 2,
        commit: UNCOMMITTED,
        authorName: '',
        authorEmail: '',
        authorTime: 0,
        committerTime: 0,
      },
      {
        line: 3,
        commit: 'b'.repeat(40),
        authorName: '',
        authorEmail: '',
        authorTime: 0,
        committerTime: 0,
      },
    ];
    const labels = labelFromBlame(blame, (c) =>
      c === sha ? { agent: 'codex', source: 'trailer' } : undefined,
    );
    expect(labels).toEqual([
      { line: 1, author: 'agent', agent: 'codex', confidence: 'medium', source: 'trailer' },
      { line: 2, author: 'human', confidence: 'low', source: 'default' },
      { line: 3, author: 'human', confidence: 'low', source: 'default' },
    ]);
    expect(labelUncommitted(2)).toHaveLength(2);
    const marked = applyMarks('f.ts', labels, [{ path: 'f.ts', lines: [1, 1], author: 'human' }]);
    expect(marked[0]).toEqual({ line: 1, author: 'human', confidence: 'high', source: 'manual' });
    expect(marked[1]).toEqual(labels[1]);
  });
});

describe('region attribution (spec section 6.5)', () => {
  const agent = (
    line: number,
    confidence: LineLabel['confidence'] = 'medium',
    a = 'codex',
  ): LineLabel => ({
    line,
    author: 'agent',
    agent: a as LineLabel['agent'] & string,
    confidence,
    source: 'trailer',
  });
  const human = (line: number): LineLabel => ({
    line,
    author: 'human',
    confidence: 'low',
    source: 'default',
  });
  const lines = (n: number) => Array.from({ length: n }, () => 'code');

  it('applies the 0.7 and 0.1 thresholds at their boundaries', () => {
    const labels = (agentCount: number) => [
      ...Array.from({ length: agentCount }, (_, i) => agent(i + 1)),
      ...Array.from({ length: 10 - agentCount }, (_, i) => human(agentCount + i + 1)),
    ];
    const region = { id: 'r', startLine: 1, endLine: 10 };
    expect(attributeRegion(region, labels(7), lines(10)).state).toBe('agent');
    expect(attributeRegion(region, labels(6), lines(10)).state).toBe('mixed');
    expect(attributeRegion(region, labels(2), lines(10)).state).toBe('mixed');
    expect(attributeRegion(region, labels(1), lines(10)).state).toBe('human');
    expect(attributeRegion(region, labels(0), lines(10))).toEqual({
      regionId: 'r',
      agentShare: 0,
      state: 'human',
      confidence: 'low',
      agents: [],
    });
    expect(attributeRegion(region, labels(5), lines(10), { agent: 0.5, human: 0 }).state).toBe(
      'agent',
    );
  });

  it('skips blank lines, takes the lowest agent confidence and lists agents', () => {
    const source = 'a\n\nb\nc\n';
    const [r] = attributeRegions(
      [{ id: 'r', startLine: 1, endLine: 4 }],
      [
        agent(1, 'high', 'codex'),
        human(2),
        agent(3, 'medium', 'claude-code'),
        agent(4, 'high', 'codex'),
      ],
      source,
    );
    expect(r).toEqual({
      regionId: 'r',
      agentShare: 1,
      state: 'agent',
      confidence: 'medium',
      agents: ['claude-code', 'codex'],
    });
    expect(
      attributeRegion({ id: 'e', startLine: 2, endLine: 2 }, [], ['a', ' ', 'b']),
    ).toMatchObject({
      state: 'human',
      confidence: 'low',
    });
    // A human-only region takes the lowest confidence of its lines (manual human = high).
    const manual: LineLabel = { line: 1, author: 'human', confidence: 'high', source: 'manual' };
    expect(attributeRegion({ id: 'm', startLine: 1, endLine: 1 }, [manual], ['x']).confidence).toBe(
      'high',
    );
  });
});

describe('attribution cache file', () => {
  const labels: LineLabel[] = [
    { line: 1, author: 'agent', agent: 'codex', confidence: 'medium', source: 'trailer' },
    { line: 2, author: 'agent', agent: 'codex', confidence: 'medium', source: 'trailer' },
    { line: 3, author: 'human', confidence: 'low', source: 'default' },
  ];
  const origins = [
    { commit: 'c'.repeat(40), time: 100 },
    { commit: 'c'.repeat(40), time: 100 },
    { commit: '0'.repeat(40), time: 0 },
  ];

  it('round-trips labels as runs, sorted by file', () => {
    const cache = {
      fingerprint: 'f',
      head: 'h'.repeat(40),
      files: new Map([
        ['b.ts', { blob: '2', dirty: true, labels, origins }],
        ['a.ts', { blob: '1', dirty: false, labels: [], origins: [] }],
      ]),
    };
    const text = stringifyCache(cache);
    expect(text.indexOf('"a.ts"')).toBeLessThan(text.indexOf('"b.ts"'));
    expect(JSON.parse(text).files['b.ts'].runs).toHaveLength(2);
    const parsed = parseCache(text, 'f');
    expect(parsed.head).toBe('h'.repeat(40));
    expect(parsed.files.get('b.ts')).toEqual({ blob: '2', dirty: true, labels, origins });
    // Origins are stored as runs of the same commit.
    expect(JSON.parse(text).files['b.ts'].origins).toHaveLength(2);
    // A repository without commits has no head.
    const noHead = stringifyCache({ fingerprint: 'f', files: new Map() });
    expect(JSON.parse(noHead)).not.toHaveProperty('head');
    expect(parseCache(noHead, 'f').head).toBeUndefined();
  });

  it('starts empty for missing, corrupt, invalid or differently fingerprinted caches', async () => {
    const text = stringifyCache({
      fingerprint: 'f',
      files: new Map([['a.ts', { blob: '1', dirty: false, labels, origins }]]),
    });
    for (const bad of [undefined, '{', '{"schemaVersion":1}', '[]'])
      expect(parseCache(bad, 'f').files.size).toBe(0);
    expect(parseCache(text, 'other').files.size).toBe(0);
    const store = fileCacheStore(join(work, 'cache-repo'));
    expect(await store.read()).toBeUndefined();
    await store.write(text);
    expect(await store.read()).toBe(text);
  });
});
