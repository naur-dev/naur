# Agent session log fixtures (Phase 4)

Real sessions, captured on 30 November 2026 before any parser was written (spec section 22,
Phase 4), then anonymised with `anonymise.ts`.

| Folder | Tool | How it was captured |
|---|---|---|
| `claude-code/` | Claude Code 2.1.330 (desktop, `entrypoint: claude-desktop`) | A real session made one Write (`src/stats.ts`) and three Edits (`src/math.ts`, `src/text.ts`) in a scratch repository. `session.jsonl` holds the 14 records of those file-tool calls and their results; all other records of the session were left out. |
| `codex/` | Codex CLI 0.171.0-alpha.13.2 (`codex exec`, bundled with the Codex desktop app) | A real `codex exec -s workspace-write` run in a scratch repository: one `FileChange` that adds `src/stats.ts` and updates `src/math.ts` and `src/text.ts`. The run wrote two rollouts (the main session and a short helper session); both are kept whole. |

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
