// Unit and small integration tests for the Phase 6 helpers, and the fixes from the Phase 6
// review: stores (migration backup), canRun, authoring prior, caches, generated and vendored
// code, git ignore checks, config lookups, diff prefixes, path resolution and exit codes.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { forEachLimit, openRepository, UNCOMMITTED } from '@naur/attribution';
import { DEFAULT_CONFIG, daysBetween, StoreVersionError } from '@naur/core';
import { afterAll, describe, expect, it } from 'vitest';
import { configKeys, parseValue, setConfigValue } from './commands/config-command.ts';
import { isUnder, nowFrom, repoRelativePath } from './commands/context.ts';
import { canRun } from './commands/doctor.ts';
import { gitIgnoresCache, ignoresCache, withCacheIgnored } from './commands/init.ts';
import { snapshotDue } from './commands/status.ts';
import { CliError, exitCodeFor } from './errors.ts';
import { ExitCode } from './exit-codes.ts';
import { churnOf, readChurn } from './measure/churn.ts';
import {
  authoringTime,
  ensureCacheIgnored,
  latestCards,
  scanFiles,
  usersAuthorTimes,
} from './measure/index.ts';
import { extractAll, isGenerated, regionsFingerprint } from './measure/regions.ts';
import { appendRecord, readStore } from './stores.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-units-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
function commitAll(cwd: string, message: string, date: string, email = 'me@example.com') {
  git(cwd, 'add', '-A');
  execFileSync(
    'git',
    [
      '-C',
      cwd,
      '-c',
      `user.email=${email}`,
      '-c',
      'user.name=Me',
      'commit',
      '--quiet',
      '-m',
      message,
    ],
    { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } },
  );
}
function newRepo(name: string): string {
  const root = join(work, name);
  mkdirSync(root, { recursive: true });
  git(root, 'init', '--quiet');
  return root;
}

const card = (regionId: string, lastReview: string, stability = 10) => ({
  schemaVersion: 2 as const,
  regionId,
  stability,
  lastReview,
  reps: 1,
  lapses: 0,
  source: 'review' as const,
});

describe('personal stores', () => {
  it('appends validated records and reads them back', async () => {
    const dir = join(work, 'store-a');
    await appendRecord(dir, 'cards', card('r1', '2026-11-01T00:00:00Z'));
    await appendRecord(dir, 'cards', card('r2', '2026-11-02T00:00:00Z'));
    expect((await readStore(dir, 'cards')).records.map((c) => c.regionId)).toEqual(['r1', 'r2']);
    // An invalid record is refused before anything is written.
    await expect(
      appendRecord(dir, 'cards', { ...card('r3', 'soon'), lastReview: 'soon' }),
    ).rejects.toThrow();
    expect(readFileSync(join(dir, 'cards.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2);
    expect((await readStore(join(work, 'nothing'), 'cards')).records).toEqual([]);
  });

  it('refuses a store written by a newer naur with exit code 2', async () => {
    const dir = join(work, 'store-b');
    mkdirSync(dir);
    writeFileSync(
      join(dir, 'cards.jsonl'),
      `${JSON.stringify({ ...card('r', '2026-11-01T00:00:00Z'), schemaVersion: 9 })}\n`,
    );
    const error = await readStore(dir, 'cards').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StoreVersionError);
    expect(exitCodeFor(error)).toBe(ExitCode.InvalidConfiguration);
  });
});

describe('helpers', () => {
  it('runs at most `limit` tasks at once, each item once', async () => {
    let running = 0;
    let peak = 0;
    const seen: number[] = [];
    await forEachLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      seen.push(n);
      running--;
    });
    expect(peak).toBe(3);
    expect(seen.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('measures days between ISO times', () => {
    expect(daysBetween('2026-11-01T00:00:00Z', '2026-11-11T12:00:00Z')).toBe(10.5);
  });

  it('keeps the last card appended per region, even with an earlier lastReview', () => {
    // Partial forgetting appends a card whose lastReview moved back (section 7.1).
    const latest = latestCards([
      card('a', '2026-11-05T00:00:00Z', 5),
      card('a', '2026-11-01T00:00:00Z', 1),
      card('b', '2026-11-02T00:00:00Z', 2),
    ]);
    expect(latest.get('a')?.stability).toBe(1);
    expect(latest.get('b')?.stability).toBe(2);
  });

  it('takes a snapshot at most once an hour', () => {
    const snap = (at: string) => ({
      schemaVersion: 2 as const,
      at,
      curve: 'fsrs-6' as const,
      coverage: null,
      baseline: null,
      agentShare: 0,
      highConfidenceShare: 0,
      regions: { agent: 0, mixed: 0, human: 0 },
    });
    const now = new Date('2026-11-30T12:00:00Z');
    expect(snapshotDue([], now)).toBe(true);
    expect(snapshotDue([snap('2026-11-30T11:30:00Z')], now)).toBe(false);
    expect(snapshotDue([snap('2026-11-30T10:59:59Z')], now)).toBe(true);
  });

  it('reads NAUR_NOW and rejects a bad one', () => {
    expect(nowFrom({ NAUR_NOW: '2026-11-30T12:00:00Z' }).toISOString()).toBe(
      '2026-11-30T12:00:00.000Z',
    );
    expect(() => nowFrom({ NAUR_NOW: 'tomorrow' })).toThrow(CliError);
    expect(nowFrom({}).getTime()).toBeGreaterThan(0);
  });

  it('matches paths under a --path folder', () => {
    expect(isUnder('src/a.ts', '')).toBe(true);
    expect(isUnder('src/a.ts', 'src')).toBe(true);
    expect(isUnder('srcx/a.ts', 'src')).toBe(false);
    expect(isUnder('src/a.ts', 'src/a.ts')).toBe(true);
  });
});

describe('authoring prior (section 9.2)', () => {
  const origins = [
    { commit: 'mine', time: 500 },
    { commit: 'mine', time: 500 },
    { commit: 'theirs', time: 900 },
    { commit: UNCOMMITTED, time: 0 },
  ];
  // Author times differ from the committer times in `origins` (a rebase moved the commits).
  const usersAuthorTime = (sha: string) => (sha === 'mine' ? 100 : undefined);

  it('starts at the latest author time when the user wrote at least half the lines', () => {
    expect(authoringTime([1, 2, 3], origins, usersAuthorTime, 10_000)).toBe(100);
  });
  it('counts uncommitted lines as the user’s, written now', () => {
    expect(authoringTime([3, 4], origins, usersAuthorTime, 10_000)).toBe(10_000);
  });
  it('gives no prior when others wrote most of the region', () => {
    expect(authoringTime([3], origins, usersAuthorTime, 10_000)).toBeUndefined();
    expect(authoringTime([], origins, usersAuthorTime, 10_000)).toBeUndefined();
  });

  it('reads author times (not committer times) of the user’s own commits', async () => {
    const root = newRepo('authors');
    writeFileSync(join(root, 'a.ts'), 'a\n');
    commitAll(root, 'mine', '2026-11-01T00:00:00Z', 'Me@Example.com');
    writeFileSync(join(root, 'b.ts'), 'b\n');
    commitAll(root, 'theirs', '2026-11-02T00:00:00Z', 'other@example.com');
    const shas = git(root, 'rev-list', 'HEAD').trim().split('\n');
    const times = await usersAuthorTimes(await openRepository(root), shas, 'me@example.com');
    expect([...times.values()]).toEqual([Date.parse('2026-11-01T00:00:00Z') / 1000]);
  });
});

describe('scanning: generated and vendored code (section 7.1)', () => {
  it('skips vendored folders at any depth', () => {
    const files = [
      'src/a.ts',
      'node_modules/x/index.js',
      'packages/web/node_modules/y/z.js',
      'crate/target/debug/build.rs',
      'lib/jquery.min.js',
      'vendor/github.com/x/y.go',
      'src/a.test.ts',
    ];
    expect(scanFiles(files, DEFAULT_CONFIG)).toEqual([
      { file: 'src/a.ts', lang: 'ts', isTest: false },
      { file: 'src/a.test.ts', lang: 'ts', isTest: true },
    ]);
  });

  it('recognises generated headers', () => {
    expect(isGenerated('// Code generated by protoc-gen-go. DO NOT EDIT.\npackage x\n')).toBe(true);
    expect(isGenerated('/**\n * @generated\n */\nexport const x = 1;\n')).toBe(true);
    expect(isGenerated(`${'\n'.repeat(20)}// DO NOT EDIT\n`)).toBe(false);
    expect(isGenerated('export function generatedName() {}\n')).toBe(false);
  });

  it('gives generated files no regions or calls, and rebuilds the cache when the fingerprint changes', async () => {
    const root = join(work, 'gen');
    mkdirSync(root);
    const body = 'export function f(a: number) {\n  const b = a + 1;\n  return g(b);\n}\n';
    writeFileSync(join(root, 'gen.ts'), `// @generated by a tool\n${body}`);
    writeFileSync(join(root, 'real.ts'), body);
    const files = [
      { file: 'gen.ts', lang: 'ts' as const },
      { file: 'real.ts', lang: 'ts' as const },
      { file: 'missing.ts', lang: 'ts' as const },
    ];
    const first = await extractAll({ root, files, minRegionLoc: 3 });
    expect(first.get('gen.ts')).toMatchObject({ generated: true, regions: [], calls: [] });
    expect(first.get('real.ts')?.regions).toHaveLength(1);
    expect(first.get('real.ts')?.calls).toEqual([{ name: 'g', line: 3 }]);
    const cacheFile = join(root, '.naur', 'cache', 'regions.json');
    const written = readFileSync(cacheFile, 'utf8');
    expect(JSON.parse(written).fingerprint).toBe(regionsFingerprint(3));
    // Warm: an unreadable file does not make the cache rewrite itself on every run.
    writeFileSync(cacheFile, written.replace('"calls":[{"name":"g"', '"calls":[{"name":"cached"'));
    const warm = await extractAll({ root, files, minRegionLoc: 3 });
    expect(warm.get('real.ts')?.calls[0]?.name).toBe('cached');
    // Another min_region_loc (or naur version or query) is another fingerprint: rebuilt.
    expect(regionsFingerprint(4)).not.toBe(regionsFingerprint(3));
    const rebuilt = await extractAll({ root, files, minRegionLoc: 4 });
    expect(rebuilt.get('real.ts')?.calls[0]?.name).toBe('g');
  });
});

describe('cache ignore rules', () => {
  it('writes .naur/cache/.gitignore once and does not mistake it for the repository rule', async () => {
    const root = newRepo('ignore');
    await ensureCacheIgnored(root);
    await ensureCacheIgnored(root);
    expect(readFileSync(join(root, '.naur', 'cache', '.gitignore'), 'utf8')).toContain('*');
    writeFileSync(join(root, '.naur', 'cache', 'regions.json'), '{}');
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).not.toContain(
      'regions.json',
    );
    const runner = await openRepository(root);
    expect(await gitIgnoresCache(runner)).toBe(false);
    writeFileSync(join(root, '.gitignore'), '.naur/\n');
    expect(await gitIgnoresCache(runner)).toBe(true);
  });

  it('recognises and adds the .gitignore line, keeping CRLF files CRLF', () => {
    expect(ignoresCache('dist/\n/.naur/cache/\n')).toBe(true);
    expect(ignoresCache('dist/\n')).toBe(false);
    expect(withCacheIgnored('dist/\r\nbuild/')).toBe(
      'dist/\r\nbuild/\r\n# naur caches (regenerated as needed)\r\n.naur/cache/\r\n',
    );
    expect(withCacheIgnored('.naur/cache/\n')).toBe('.naur/cache/\n');
  });
});

describe('config keys and values', () => {
  it('lists leaf keys and only own keys count', () => {
    const keys = configKeys();
    expect(keys).toContain('drills.mix.spot_bug');
    expect(keys).toContain('scan.min_region_loc');
    expect(keys).not.toContain('schema_version');
    expect(() => setConfigValue(DEFAULT_CONFIG, 'constructor', '1')).toThrow(/Unknown setting/);
  });
  it('parses values by the setting’s type', () => {
    expect(parseValue('5', 3)).toBe(5);
    expect(parseValue('true', false)).toBe(true);
    expect(parseValue('ts, go', ['js'])).toEqual(['ts', 'go']);
    expect(parseValue('openai', 'anthropic')).toBe('openai');
    expect(setConfigValue(DEFAULT_CONFIG, 'risk.churn_weight', '2').risk.churn_weight).toBe(2);
    expect(() => setConfigValue(DEFAULT_CONFIG, 'ai.provider', 'skynet')).toThrow(CliError);
  });
});

describe('canRun (doctor test command health)', () => {
  it('finds programs on PATH, with PATHEXT on Windows, and paths', async () => {
    const bin = join(work, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'runner.CMD'), '@echo off\n');
    writeFileSync(join(bin, 'tool'), '#!/bin/sh\n');
    expect(await canRun('runner', { Path: bin, PATHEXT: '.EXE;.CMD' }, work, 'win32')).toBe(true);
    expect(await canRun('runner', { PATH: bin }, work, 'linux')).toBe(false);
    expect(await canRun('tool', { PATH: bin }, work, 'linux')).toBe(true);
    expect(await canRun('bin/tool', {}, work, 'linux')).toBe(true);
    expect(await canRun('nope', { PATH: bin }, work, 'linux')).toBe(false);
  });
});

describe('churn from real git history', () => {
  it('maps history to today’s lines despite diff.mnemonicPrefix and caches it per HEAD', async () => {
    const root = newRepo('churn');
    git(root, 'config', 'diff.mnemonicPrefix', 'true');
    git(root, 'config', 'diff.noprefix', 'true');
    const lines = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`);
    writeFileSync(join(root, 'a.ts'), `${lines.join('\n')}\n`);
    commitAll(root, 'one', '2026-11-01T00:00:00Z');
    lines[4] = 'line 5 changed';
    writeFileSync(join(root, 'a.ts'), `${lines.join('\n')}\n`);
    commitAll(root, 'two', '2026-11-10T00:00:00Z');
    // Uncommitted: three new lines at the top move line 5 to line 8.
    writeFileSync(join(root, 'a.ts'), `x\ny\nz\n${lines.join('\n')}\n`);
    const runner = await openRepository(root);
    const head = git(root, 'rev-parse', 'HEAD').trim();
    const options = {
      since: new Date('2026-10-01T00:00:00Z'),
      currentFiles: new Set(['a.ts']),
      head,
      dirty: true,
    };
    const cold = await readChurn(runner, options);
    expect(churnOf(cold.get('a.ts'), 8, 8)).toBe(2); // created in "one", changed in "two"
    expect(churnOf(cold.get('a.ts'), 1, 3)).toBe(0); // uncommitted lines are not commits
    expect(existsSync(join(root, '.naur', 'cache', 'churn.json'))).toBe(true);
    const warm = await readChurn(runner, options);
    expect(warm).toEqual(cold);
    // A later window drops "one" from the cached history.
    const later = await readChurn(runner, { ...options, since: new Date('2026-11-05T00:00:00Z') });
    expect(churnOf(later.get('a.ts'), 8, 8)).toBe(1);
  });
});

describe('--path resolution', () => {
  it('resolves through a symlinked working folder to git’s real top level', async () => {
    const root = newRepo('real-root');
    mkdirSync(join(root, 'src'));
    const link = join(work, 'linked-root');
    try {
      symlinkSync(root, link, 'junction');
    } catch {
      return; // no permission to create links here
    }
    const runner = await openRepository(link);
    expect(await repoRelativePath(runner.root, link, 'src')).toBe('src');
    expect(await repoRelativePath(runner.root, join(link, 'src'), '.')).toBe('src');
    await expect(repoRelativePath(runner.root, link, '..')).rejects.toThrow(CliError);
  });

  it('uses the on-disk letter case on case-insensitive file systems', async () => {
    const root = newRepo('case-root');
    mkdirSync(join(root, 'src', 'Util'), { recursive: true });
    const insensitive = existsSync(join(root, 'SRC'));
    const resolved = await repoRelativePath(root, root, 'SRC/util');
    expect(resolved).toBe(insensitive ? 'src/Util' : 'SRC/util');
    expect(readdirSync(root)).toContain('src');
  });
});
