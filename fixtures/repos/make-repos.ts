// Builds fixture git repositories for attribution tests (Phase 3), with the ground truth.
//
// The builder keeps its own model of every file: each line remembers the label of the commit
// that last wrote it. Lines are unique, so git blame must agree with the model. The expected
// labels are therefore known independently of the code under test.
//
// Repositories are created under the OS temp dir by the tests and deleted afterwards; they are
// never committed. Dates, identities and config are fixed, so every run builds the same repo.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentId, LineLabel } from '@naur/core';

export type Expected = Omit<LineLabel, 'line'>;

export interface Person {
  name: string;
  email: string;
}

interface ModelLine {
  text: string;
  expected: Expected;
}

export const HUMAN: Expected = { author: 'human', confidence: 'low', source: 'default' };
export const trailer = (agent: AgentId): Expected => ({
  author: 'agent',
  agent,
  confidence: 'medium',
  source: 'trailer',
});
export const bot = (agent: AgentId): Expected => ({
  author: 'agent',
  agent,
  confidence: 'medium',
  source: 'bot-author',
});

export const ALICE: Person = { name: 'Alice Human', email: 'alice@example.com' };
export const BOB: Person = { name: 'Bob Human', email: 'bob@example.com' };

/** A tiny git repository builder that tracks the expected label of every line. */
export class FixtureRepo {
  readonly root: string;
  private readonly files = new Map<string, ModelLine[]>();
  private readonly eol = new Map<string, '\n' | '\r\n'>();
  private clock = Date.UTC(2026, 0, 1) / 1000;
  private readonly env: NodeJS.ProcessEnv;

  constructor(root: string) {
    this.root = root;
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
    this.env = {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(root, '..', 'no-global-gitconfig'),
      LC_ALL: 'C',
    };
    this.git(['init', '--quiet', '--initial-branch=main']);
    for (const [key, value] of [
      ['core.autocrlf', 'false'],
      ['core.safecrlf', 'false'],
      ['commit.gpgsign', 'false'],
      ['user.name', 'Fixture'],
      ['user.email', 'fixture@example.com'],
    ] as const) {
      this.git(['config', key, value]);
    }
  }

  git(args: string[], env: NodeJS.ProcessEnv = {}): string {
    return execFileSync('git', ['-C', this.root, ...args], {
      env: { ...this.env, ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  private flush(path: string): void {
    const lines = this.files.get(path) ?? [];
    const eol = this.eol.get(path) ?? '\n';
    const full = join(this.root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, lines.map((l) => l.text + eol).join(''));
  }

  /** Creates or overwrites a file; every line gets `expected`. */
  write(path: string, lines: string[], expected: Expected, eol: '\n' | '\r\n' = '\n'): void {
    this.eol.set(path, eol);
    this.files.set(
      path,
      lines.map((text) => ({ text, expected })),
    );
    this.flush(path);
  }

  append(path: string, lines: string[], expected: Expected): void {
    this.files.get(path)?.push(...lines.map((text) => ({ text, expected })));
    this.flush(path);
  }

  /** Replaces line `line` (1-based). */
  replace(path: string, line: number, text: string, expected: Expected): void {
    const lines = this.files.get(path) as ModelLine[];
    lines[line - 1] = { text, expected };
    this.flush(path);
  }

  /** Moves `count` lines starting at `from` (1-based) to after line `after` of what remains. */
  move(path: string, from: number, count: number, after: number): void {
    const lines = this.files.get(path) as ModelLine[];
    const block = lines.splice(from - 1, count);
    lines.splice(after, 0, ...block);
    this.flush(path);
  }

  /** Commits everything with a fixed date, one minute after the previous commit. */
  commit(author: Person, message: string): string {
    this.clock += 60;
    const date = `${this.clock} +0000`;
    this.git(['add', '-A']);
    this.git(['commit', '--quiet', '--no-verify', '-m', message], {
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: author.name,
      GIT_COMMITTER_EMAIL: author.email,
      GIT_COMMITTER_DATE: date,
    });
    return this.git(['rev-parse', 'HEAD']).trim();
  }

  /** Expected labels of every line of every file the builder wrote. */
  truth(): Map<string, Expected[]> {
    return new Map(
      [...this.files.entries()].map(([path, lines]) => [path, lines.map((l) => l.expected)]),
    );
  }

  /** Overrides the expected labels of some lines (for manual marks). */
  expect(path: string, lines: number[], expected: Expected): void {
    const model = this.files.get(path) as ModelLine[];
    for (const line of lines) (model[line - 1] as ModelLine).expected = expected;
  }
}

/** Unique, realistic-looking lines: `  const <tag>N = compute('<tag>', N);`. */
export function linesOf(tag: string, count: number, start = 1): string[] {
  return Array.from(
    { length: count },
    (_, i) => `  const ${tag.replace(/\W/g, '_')}${start + i} = compute('${tag}', ${start + i});`,
  );
}

const fn = (name: string, body: string[]) => [`export function ${name}() {`, ...body, '}'];
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * The attribution fixture: one commit per trailer and bot-author case, human edits on agent
 * code, uncommitted changes, an untracked file, a CRLF file, moved lines and manual marks.
 */
export function makeAttributionRepo(root: string): FixtureRepo {
  const repo = new FixtureRepo(root);
  repo.write('src/human.ts', fn('human', linesOf('human', 6)), HUMAN);
  repo.write('README.md', ['# Fixture', '', 'Written by a person.'], HUMAN);
  repo.commit(ALICE, 'Add human code');

  // Trailers, one per tool, in the formats the tools write (spec section 6.4).
  repo.write('src/claude.ts', fn('claude', linesOf('claude', 6)), trailer('claude-code'));
  repo.commit(ALICE, 'Add claude code\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>');

  repo.write('src/claude-footer.ts', fn('footer', linesOf('footer', 4)), trailer('claude-code'));
  repo.commit(
    ALICE,
    'Add footer code\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)',
  );

  repo.write('src/codex.ts', fn('codex', linesOf('codex', 6)), trailer('codex'));
  repo.commit(BOB, 'Add codex code\n\nCo-authored-by: Codex <noreply@openai.com>');

  repo.write('src/cursor.ts', fn('cursor', linesOf('cursor', 5)), trailer('cursor'));
  repo.commit(BOB, 'Add cursor code\n\nCO-AUTHORED-BY: Cursor Agent <cursoragent@cursor.com>');

  repo.write(
    'src/copilot-trailer.ts',
    fn('copilotTrailer', linesOf('copilotTrailer', 4)),
    trailer('copilot'),
  );
  repo.commit(ALICE, 'Add copilot code\n\nCo-authored-by: GitHub Copilot <copilot@github.com>');

  // Mentions a trailer in the middle of a line: not a trailer, so human.
  repo.write('src/not-a-trailer.ts', fn('notTrailer', linesOf('notTrailer', 4)), HUMAN);
  repo.commit(ALICE, 'Explain why we drop Co-Authored-By: Claude <noreply@anthropic.com> lines');

  // Bot authors: the agent made the commit itself.
  repo.write('src/copilot-bot.ts', fn('copilotBot', linesOf('copilotBot', 4)), bot('copilot'));
  repo.commit(
    { name: 'copilot-swe-agent[bot]', email: '198982749+Copilot@users.noreply.github.com' },
    'Implement feature\n\nCo-authored-by: Alice Human <alice@example.com>',
  );
  repo.write('src/cursor-cloud.ts', fn('cursorCloud', linesOf('cursorCloud', 4)), bot('cursor'));
  repo.commit({ name: 'Cursor Agent', email: 'cursoragent@cursor.com' }, 'Cloud agent change');
  repo.write('src/devin.ts', fn('devin', linesOf('devin', 4)), bot('devin'));
  repo.commit(
    {
      name: 'devin-ai-integration[bot]',
      email: '158243242+devin-ai-integration[bot]@users.noreply.github.com',
    },
    'Devin change',
  );
  repo.write('src/deep/nested/jules.ts', fn('jules', linesOf('jules', 4)), bot('jules'));
  repo.commit(
    {
      name: 'google-labs-jules[bot]',
      email: '161369871+google-labs-jules[bot]@users.noreply.github.com',
    },
    'Jules change',
  );

  // A human edits one line of agent code and appends more: those lines are human (step 7).
  repo.write('src/mixed.ts', fn('mixed', linesOf('mixed', 8)), trailer('claude-code'));
  repo.commit(BOB, 'Add mixed code\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>');
  repo.replace('src/mixed.ts', 4, "  const mixedEdited = compute('edited by a person', 3);", HUMAN);
  repo.append('src/claude.ts', fn('claudeFollowUp', linesOf('followUp', 3)), HUMAN);
  repo.commit(ALICE, 'Tweak mixed code by hand');

  // A CRLF file written by an agent.
  repo.write('src/crlf.ts', fn('crlf', linesOf('crlf', 4)), trailer('codex'), '\r\n');
  repo.commit(BOB, 'Add CRLF file\n\nCo-authored-by: Codex <noreply@openai.com>');

  // Agent code a human later moves within the file: blame -M keeps the agent.
  repo.write(
    'src/moved.ts',
    [...fn('movedA', linesOf('movedAlphaBlock', 5)), ...fn('movedB', linesOf('movedBetaBlock', 5))],
    trailer('claude-code'),
  );
  repo.commit(ALICE, 'Add moved code\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
  repo.move('src/moved.ts', 1, 7, 7);
  repo.commit(ALICE, 'Reorder functions');

  // Files the manual marks below apply to.
  repo.write(
    'src/overridden.ts',
    fn('overridden', linesOf('overridden', 4)),
    trailer('claude-code'),
  );
  repo.commit(ALICE, 'Add code a person rewrote\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
  repo.write('gen/schema.ts', fn('schema', linesOf('schema', 4)), HUMAN);
  repo.write('gen/sub/types.ts', fn('types', linesOf('types', 3)), HUMAN);
  repo.write('src/marked-range.ts', fn('markedRange', linesOf('markedRange', 8)), HUMAN);
  repo.commit(BOB, 'Add generated code');

  // Uncommitted changes: a modified line in an agent file and a new untracked file.
  repo.replace('src/codex.ts', 3, "  const codexLocal = compute('not committed yet', 2);", HUMAN);
  repo.write('src/untracked.ts', fn('untracked', linesOf('untracked', 3)), HUMAN);

  // Manual marks (spec section 6.1, priority 1): ranges, whole files and folders.
  const manualAgent = (agent: AgentId): Expected => ({
    author: 'agent',
    agent,
    confidence: 'high',
    source: 'manual',
  });
  const manualHuman: Expected = { author: 'human', confidence: 'high', source: 'manual' };
  mkdirSync(join(root, '.naur'), { recursive: true });
  writeFileSync(
    join(root, '.naur', 'marks.toml'),
    [
      'schema_version = 1',
      '',
      '[[marks]]',
      'path = "src/human.ts"',
      'lines = "2-4"',
      'author = "agent"',
      'agent = "claude-code"',
      '',
      '[[marks]]',
      'path = "src/overridden.ts"',
      'author = "human"',
      '',
      '[[marks]]',
      'path = "gen/"',
      'author = "agent"',
      'agent = "codex"',
      '',
      '[[marks]]',
      'path = "gen/sub/"',
      'author = "agent"',
      'agent = "opencode"',
      '',
      '[[marks]]',
      'path = "src/marked-range.ts"',
      'author = "agent"',
      '',
      '[[marks]]',
      'path = "src/marked-range.ts"',
      'lines = "3-5"',
      'author = "human"',
      '',
    ].join('\n'),
  );
  repo.expect('src/human.ts', [2, 3, 4], manualAgent('claude-code'));
  repo.expect('src/overridden.ts', range(1, 6), manualHuman);
  repo.expect('gen/schema.ts', range(1, 6), manualAgent('codex'));
  repo.expect('gen/sub/types.ts', range(1, 5), manualAgent('opencode'));
  repo.expect('src/marked-range.ts', range(1, 10), manualAgent('unknown-agent'));
  repo.expect('src/marked-range.ts', [3, 4, 5], manualHuman);
  return repo;
}
