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
  // A CRLF file keeps its "\r" at the end of the replaced line.
  const current = lines[line - 1] ?? '';
  const cr = current.endsWith('\r') ? '\r' : '';
  if (current.slice(0, current.length - cr.length) !== from) {
    throw new FixtureError(
      `${file}:${line} is ${JSON.stringify(lines[line - 1])}, expected ${JSON.stringify(from)}`,
    );
  }
  lines[line - 1] = to + cr;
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

// ---------------------------------------------------------------------------------------------
// Phase 5: Copilot CLI, OpenCode and Cursor. Each repository follows the same scenario:
//   A. a person's base commit, a day before the session;
//   B. the agent's changes committed without a trailer (only the log can attribute them),
//      with one agent line a person changed before committing;
//   C. a person's later commit that edits another agent line;
//   then an uncommitted edit by a person of a third agent line.
// ---------------------------------------------------------------------------------------------

/** One line a person changes: file, 1-based line, old text, new text. */
type LineEdit = [file: string, line: number, from: string, to: string];

interface ToolScenario {
  tool: 'copilot' | 'opencode' | 'cursor';
  /** Latest event time of the captured session, in Unix seconds. */
  last: number;
  inAgentCommit: LineEdit;
  laterCommit: LineEdit;
  /** Text a person appends to a file in the later commit (a copy of a common agent line). */
  laterAppend?: [file: string, text: string];
  uncommitted: LineEdit;
  /** Puts the captured store under `home` for a repository at `root`; returns the files. */
  install: (home: string, root: string) => Promise<string[]>;
}

async function buildToolRepo(work: string, scenario: ToolScenario): Promise<LogRepo> {
  const root = join(work, `${scenario.tool}-repo`);
  const fixture = join(here, scenario.tool);
  initRepo(root);
  copyTree(join(fixture, 'repo', 'before'), root);
  writeFileSync(join(root, 'package.json'), BASE_PACKAGE);
  commit(root, 'Human base code', scenario.last - 86_400);

  copyTree(join(fixture, 'repo', 'after'), root);
  replaceLine(root, ...scenario.inAgentCommit);
  commit(root, 'Add statistics, roundTo and slugify', scenario.last + 120);

  replaceLine(root, ...scenario.laterCommit);
  if (scenario.laterAppend)
    appendFileSync(join(root, scenario.laterAppend[0]), scenario.laterAppend[1]);
  commit(root, 'Adjust a helper', scenario.last + 720);

  replaceLine(root, ...scenario.uncommitted);

  const home = join(work, `${scenario.tool}-home`);
  return { root, home, logs: await scenario.install(home, root) };
}

/** Replaces "__REPO__" in every text value of a SQLite fixture (JSON-escaped inside JSON). */
async function installSqlite(source: string, target: string, root: string): Promise<string> {
  const { openSqlite, queryRows } = await import('@naur/attribution');
  const db = await openSqlite(source);
  try {
    const tables = queryRows(db, "select name from sqlite_master where type = 'table'").map((r) =>
      String(r.name),
    );
    const escaped = JSON.stringify(root).slice(1, -1);
    for (const table of tables) {
      const columns = queryRows(db, `pragma table_info("${table}")`).map((c) => String(c.name));
      for (const column of columns) {
        // JSON text holds the path with escaped backslashes; plain text holds it as is.
        db.run(
          `update "${table}" set "${column}" = replace("${column}", '__REPO__', ` +
            `case when json_valid("${column}") and substr("${column}", 1, 1) in ('{', '[') then ? else ? end) ` +
            `where typeof("${column}") = 'text' and instr("${column}", '__REPO__') > 0`,
          [escaped, root],
        );
      }
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, db.export());
  } finally {
    db.close();
  }
  return target;
}

export function makeCopilotRepo(work: string): Promise<LogRepo> {
  const log = join(here, 'copilot', 'events.jsonl');
  return buildToolRepo(work, {
    tool: 'copilot',
    last: logTimes(readFileSync(log, 'utf8')).last,
    inAgentCommit: [
      'src/stats.ts',
      2,
      '  if (values.length === 0) throw new RangeError("values cannot be empty");',
      '  if (values.length === 0) throw new RangeError("mean of an empty list");',
    ],
    laterCommit: [
      'src/math.ts',
      10,
      '  const factor = 10 ** digits;',
      '  const factor = 10 ** Math.trunc(digits);',
    ],
    uncommitted: [
      'src/text.ts',
      12,
      String.raw`    .replace(/[\s_-]+/g, "-")`,
      String.raw`    .replace(/[\s_-]+/g, "_")`,
    ],
    install: async (home, root) => {
      const sessionId = /"sessionId":"([^"]+)"/.exec(readFileSync(log, 'utf8'))?.[1] ?? 'session';
      return [installLog(log, join(home, 'session-state', sessionId, 'events.jsonl'), root)];
    },
  });
}

export async function makeOpenCodeRepo(work: string): Promise<LogRepo> {
  const db = join(here, 'opencode', 'opencode.db');
  const { openSqlite, queryRows } = await import('@naur/attribution');
  const store = await openSqlite(db);
  const ends = queryRows(
    store,
    "select max(coalesce(json_extract(data, '$.state.time.end'), json_extract(data, '$.time.end'), 0)) as t from part",
  );
  store.close();
  return buildToolRepo(work, {
    tool: 'opencode',
    last: Math.ceil(Number(ends[0]?.t ?? 0) / 1000),
    inAgentCommit: [
      'src/math.ts',
      10,
      '  const factor = Math.pow(10, digits);',
      '  const factor = 10 ** digits;',
    ],
    laterCommit: ['src/stats.ts', 24, '    squared += diff * diff;', '    squared += diff ** 2;'],
    uncommitted: ['src/text.ts', 13, '    .join("-");', '    .join("_");'],
    install: async (home, root) => [
      await installSqlite(db, join(home, 'opencode', 'opencode.db'), root),
    ],
  });
}

export async function makeCursorRepo(work: string): Promise<LogRepo> {
  const db = join(here, 'cursor', 'ai-code-tracking.db');
  const { openSqlite, queryRows } = await import('@naur/attribution');
  const store = await openSqlite(db);
  const latest = queryRows(store, 'select max(timestamp) as t from ai_code_hashes');
  store.close();
  return buildToolRepo(work, {
    tool: 'cursor',
    last: Math.ceil(Number(latest[0]?.t ?? 0) / 1000),
    inAgentCommit: [
      'src/stats.ts',
      3,
      '    throw new RangeError("Cannot compute mean of empty list");',
      '    throw new RangeError("mean of an empty list");',
    ],
    laterCommit: [
      'src/math.ts',
      12,
      '  const factor = 10 ** digits;',
      '  const factor = 10 ** Math.trunc(digits);',
    ],
    // A person's later function reuses "let total = 0;", which the agent also wrote in this
    // file: Cursor's hash cannot tell the two apart, so the copy must not be taken for the
    // agent's (it has no matching neighbour).
    laterAppend: [
      'src/stats.ts',
      '\nexport function count(values: number[]): number {\n  let total = 0;\n  return values.length + total;\n}\n',
    ],
    uncommitted: ['src/text.ts', 13, '    .join("-");', '    .join("_");'],
    install: async (home, root) => [
      await installSqlite(db, join(home, 'ai-tracking', 'ai-code-tracking.db'), root),
    ],
  });
}
