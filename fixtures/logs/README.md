# Agent session log fixtures (Phases 4 and 5)

Real sessions, captured on 30 November 2026 before any parser was written (spec section 22,
Phases 4 and 5), then anonymised with `anonymise.ts` (JSONL logs) or `anonymise-sqlite.ts`
(SQLite stores). Each tool got the same task in its own scratch repository: create
`src/stats.ts`, change `clamp` and add `roundTo` in `src/math.ts`, add `slugify` to `src/text.ts`.
The formats are described in `packages/attribution/FORMATS.md`.

| Folder | Tool | How it was captured |
|---|---|---|
| `claude-code/` | Claude Code 2.1.330 (desktop, `entrypoint: claude-desktop`) | A real session made one Write (`src/stats.ts`) and three Edits (`src/math.ts`, `src/text.ts`) in a scratch repository. `session.jsonl` holds the 14 records of those file-tool calls and their results; all other records of the session were left out. |
| `codex/` | Codex CLI 0.171.0-alpha.13.2 (`codex exec`, bundled with the Codex desktop app) | A real `codex exec -s workspace-write` run in a scratch repository: one `FileChange` that adds `src/stats.ts` and updates `src/math.ts` and `src/text.ts`. The run wrote two rollouts (the main session and a short helper session); both are kept whole. |
| `copilot/` | Copilot CLI 1.0.117 (`copilot -p … --allow-all-tools`, model chosen by Copilot) | One `apply_patch` call that adds `src/stats.ts` (with CRLF line endings) and updates the other two files. `events.jsonl` is the whole session log. |
| `opencode/` | OpenCode 1.19.6 (`opencode run` with a free model, its own data folder) | `write` and `edit` tool calls. `opencode.db` holds the session, project, message and part rows of that session only. |
| `cursor/` | Cursor agent CLI 2026.11.22 (`cursor-agent -p --trust --force`) | `ai-code-tracking.db` holds the 51 line hashes and 3 tracked files Cursor recorded for the session. |
| `sqlite/` | (made by a script) | `wal.db` and `wal.db-wal`: a tiny database whose last two rows are only in the WAL file, for the WAL reader. |

Gemini CLI 0.71.1 was installed but could not be captured: Google sign-in for individuals was
retired (see PROGRESS.md, Phase 5).

`repo/before` and `repo/after` hold each scratch repository's files before and after the
agent's edits. `make-log-repos.ts` rebuilds fixture repositories from them.

## Anonymisation

`anonymise.ts` keeps the structure of every record (keys, nesting, arrays, numbers, booleans)
and:

- replaces the scratch repository's path with `__REPO__` (tests substitute a real folder);
- records the Claude Code session's `cwd`, which was another project, as `__REPO__`;
- replaces UUIDs and `toolu_`, `msg_`, `req_` and `call_` IDs with stable fake IDs;
- replaces every other string value whose key is not on its allow-list with `[redacted]`,
  so prompts, reasoning, instructions, account IDs and tool output are not committed;
- refuses to write output that still contains a personal marker. The markers are worked out
  when it runs (the OS user name, the home folder, the capture path and folder name, and any
  extra markers in `NAUR_ANON_MARKERS`, comma-separated), so none are committed.

Run it again with: `node fixtures/logs/anonymise.ts <agent> <capture-repo> <out.jsonl> <log.jsonl>...`

`anonymise-sqlite.ts` applies the same rules to a SQLite store. It copies only the tables an
adapter reads, with their original `CREATE` statements, and only the rows that belong to the
capture repository; it scrubs JSON columns key by key, rewrites path columns, replaces ID
columns with fake IDs, and redacts other text columns. Run it with
`node --conditions=source fixtures/logs/anonymise-sqlite.ts <opencode|cursor> <capture-repo> <out.db> <store.db>`.
The allow-lists for both scripts are per agent, in `scrub.ts`.

## Scenario

`make-log-repos.ts` builds two repositories:

- **claude-repo:**
  - the agent's work is committed without a trailer;
  - a later commit by a person edits two agent lines and adds `src/middle.ts`, which reuses
    one of the agent's lines word for word;
  - an uncommitted edit changes an agent line;
  - `src/notes.ts` is untracked.
- **codex-repo:**
  - `stats.ts` and `math.ts` are committed without a trailer, with a comment the person
    rewrote before committing;
  - `text.ts` is committed with the Codex trailer, plus a line the person added before
    committing;
  - a later commit by a person edits an agent line, and an uncommitted edit changes
    another.

For Copilot CLI, OpenCode and Cursor, each repository is built the same way:

- the agent's work is committed without a trailer, with one agent line a person changed
  before committing;
- a later commit by a person edits another agent line;
- an uncommitted edit changes a third agent line.

## Hand labels

`expected-labels.json` was written by hand, line by line, from the scenario in
`make-log-repos.ts` and the files above. It is not produced by naur. Per file, each line is
`A` (written by the repository's agent), `H` (written by a person) or `-` (blank, not scored).

Rules used for labelling:

- A line is `A` if the agent wrote it and nobody changed it since, including short lines such
  as a closing `}` that the agent added.
- A line a person changed after the agent wrote it is `H`.
- Lines the person wrote (the base commit, later commits, uncommitted edits, untracked files)
  are `H`.
