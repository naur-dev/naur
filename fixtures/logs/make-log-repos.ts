// Builds the hand-labelled fixture repositories for agent session logs (Phase 4).
//
// Each repository replays one captured session (see README.md):
//   A. a person's base commit, dated a day before the session;
//   B. the agent's changes, committed a few minutes after the session
//      (Claude Code: no trailer, so only the log can attribute them;
//       Codex: with the Codex trailer, so log and trailer agree);
//   C. a person's later commit that edits agent lines;
//   then uncommitted edits by a person (and, for Claude Code, an untracked file).
// The captured logs are installed into a fake CLAUDE_CONFIG_DIR / CODEX_HOME with "__REPO__"
// replaced by the repository's real path. expected-labels.json holds the hand labels.
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

const here = import.meta.dirname;

export interface LogRepo {
  /** The repository's top level. */
  root: string;
  /** CLAUDE_CONFIG_DIR or CODEX_HOME holding the installed logs. */
  home: string;
  /** Installed log files. */
  logs: string[];
}

const HUMAN = { name: 'Human Dev', email: 'human@example.com' };

/** The fixture files do not look like the scenario expects (a capture was changed). */
export class FixtureError extends Error {
  override readonly name = 'FixtureError';
}

function git(root: string, args: string[], env: NodeJS.ProcessEnv = {}): string {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(root, '..', 'no-global-gitconfig'),
      ...env,
    },
  });
}

function initRepo(root: string): void {
  mkdirSync(root, { recursive: true });
  git(root, ['init', '--quiet', '--initial-branch=main']);
  for (const [key, value] of [
    ['core.autocrlf', 'false'],
    ['commit.gpgsign', 'false'],
    ['user.name', HUMAN.name],
    ['user.email', HUMAN.email],
  ] as const) {
    git(root, ['config', key, value]);
  }
}

function commit(root: string, message: string, unixSeconds: number): void {
  const date = `${unixSeconds} +0000`;
  git(root, ['add', '-A']);
  git(root, ['commit', '--quiet', '--no-verify', '-m', message], {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  });
}

function copyTree(from: string, to: string): void {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) {
      mkdirSync(target, { recursive: true });
      copyTree(source, target);
    } else {
      copyFileSync(source, target);
    }
  }
}

/** Replaces line `line` (1-based) of a file, checking the old text first. */
function replaceLine(root: string, file: string, line: number, from: string, to: string): void {
  const path = join(root, file);
  const lines = readFileSync(path, 'utf8').split('\n');
  if (lines[line - 1] !== from) {
    throw new FixtureError(
      `${file}:${line} is ${JSON.stringify(lines[line - 1])}, expected ${JSON.stringify(from)}`,
    );
  }
  lines[line - 1] = to;
  writeFileSync(path, lines.join('\n'));
}

/** Earliest and latest record timestamps of a fixture log, in Unix seconds. */
function logTimes(logText: string): { first: number; last: number } {
  const times = [...logText.matchAll(/"timestamp":"([^"]+)"/g)].map(
    (m) => Date.parse(m[1] as string) / 1000,
  );
  return { first: Math.floor(Math.min(...times)), last: Math.ceil(Math.max(...times)) };
}

/** Writes a fixture log with "__REPO__" replaced by the real (JSON-escaped) repository path. */
function installLog(source: string, target: string, root: string): string {
  mkdirSync(dirname(target), { recursive: true });
  const escaped = JSON.stringify(root).slice(1, -1);
  writeFileSync(target, readFileSync(source, 'utf8').replaceAll('__REPO__', escaped));
  return target;
}

/** The folder name Claude Code uses for a working directory: every non-alphanumeric char is "-". */
export function claudeProjectFolder(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

const BASE_PACKAGE = '{\n  "name": "capture",\n  "private": true,\n  "type": "module"\n}\n';

export function makeClaudeRepo(work: string): LogRepo {
  const root = join(work, 'claude-repo');
  const fixture = join(here, 'claude-code');
  const logText = readFileSync(join(fixture, 'session.jsonl'), 'utf8');
  const { first, last } = logTimes(logText);

  initRepo(root);
  copyTree(join(fixture, 'repo', 'before'), root);
  writeFileSync(join(root, 'package.json'), BASE_PACKAGE);
  commit(root, 'Human base code', first - 86_400);

  copyTree(join(fixture, 'repo', 'after'), root);
  commit(root, 'Add statistics, lerp and text helpers', last + 120);

  replaceLine(
    root,
    'src/stats.ts',
    22,
    '  return squares / values.length;',
    '  return squares / (values.length - 1); // sample variance',
  );
  replaceLine(
    root,
    'src/math.ts',
    11,
    '  const t = clamp(amount, 0, 1);',
    '  const t = clamp(amount, 0, 1); // keep t in [0, 1]',
  );
  // A person's own helper that reuses one of the agent's lines word for word, elsewhere.
  writeFileSync(
    join(root, 'src', 'middle.ts'),
    [
      "// A person's own helper.",
      'export function middleOf(sorted: number[]): number {',
      '  const middle = Math.floor(sorted.length / 2);',
      '  return sorted[middle] ?? 0;',
      '}',
      '',
    ].join('\n'),
  );
  commit(root, 'Use sample variance', last + 720);

  replaceLine(
    root,
    'src/text.ts',
    18,
    "  if (words.length <= limit) return words.join(' ');",
    "  if (limit <= 0 || words.length <= limit) return words.join(' ');",
  );
  writeFileSync(
    join(root, 'src', 'notes.ts'),
    '// Notes kept by a person.\nexport const NOTES = [\n  "check the edge cases",\n];\n',
  );

  const home = join(work, 'claude-home');
  const sessionId = /"sessionId":"([^"]+)"/.exec(logText)?.[1] ?? 'session';
  const log = installLog(
    join(fixture, 'session.jsonl'),
    join(home, 'projects', claudeProjectFolder(root), `${sessionId}.jsonl`),
    root,
  );
  return { root, home, logs: [log] };
}

export function makeCodexRepo(work: string): LogRepo {
  const root = join(work, 'codex-repo');
  const fixture = join(here, 'codex');
  const sessions = readdirSync(fixture)
    .filter((f) => f.endsWith('.jsonl'))
    .sort();
  const { first, last } = logTimes(
    sessions.map((f) => readFileSync(join(fixture, f), 'utf8')).join('\n'),
  );

  initRepo(root);
  copyTree(join(fixture, 'repo', 'before'), root);
  writeFileSync(join(root, 'package.json'), BASE_PACKAGE);
  commit(root, 'Human base code', first - 86_400);

  // B1: stats.ts and math.ts committed without a trailer (only the log can attribute them),
  // with one comment rewritten by a person before committing.
  const after = join(fixture, 'repo', 'after', 'src');
  copyFileSync(join(after, 'stats.ts'), join(root, 'src', 'stats.ts'));
  copyFileSync(join(after, 'math.ts'), join(root, 'src', 'math.ts'));
  replaceLine(
    root,
    'src/stats.ts',
    18,
    '// Calculates the population standard deviation.',
    '// Population standard deviation: divides by n, not n - 1.',
  );
  commit(root, 'Add statistics and roundTo', last + 120);

  // B2: text.ts committed with the Codex trailer, plus a line a person added before committing
  // (step 7: the trailer covers the commit, but the log shows the agent did not write it).
  copyFileSync(join(after, 'text.ts'), join(root, 'src', 'text.ts'));
  appendFileSync(join(root, 'src', 'text.ts'), "\nexport const SEPARATOR = '-';\n");
  commit(root, 'Add slugify\n\nCo-authored-by: Codex <noreply@openai.com>', last + 180);

  replaceLine(
    root,
    'src/math.ts',
    17,
    '  return Math.round(value * factor) / factor;',
    '  return Math.round((value + Number.EPSILON) * factor) / factor;',
  );
  commit(root, 'Round half up reliably', last + 720);

  replaceLine(
    root,
    'src/text.ts',
    8,
    "  return title.trim().toLowerCase().replace(/\\s+/g, '-');",
    "  return title.trim().toLowerCase().replace(/[\\s_]+/g, '-');",
  );

  const home = join(work, 'codex-home');
  const logs = sessions.map((f) =>
    installLog(
      join(fixture, f),
      join(home, 'sessions', '2026', '11', '30', f.replace('-session-', '-')),
      root,
    ),
  );
  return { root, home, logs };
}
