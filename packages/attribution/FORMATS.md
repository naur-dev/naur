# Agent log formats

Where each agent tool stores its sessions, and what naur reads from them. Every format here was
checked against a real session captured on the maintainer's machine (Windows 11) before its
adapter was written. The anonymised captures are in `fixtures/logs/<tool>/` (see
`fixtures/logs/README.md`). Formats change often: recapture when a tool updates, and update this
file and the fixtures together.

naur opens every log and database read-only and never changes them (CLAUDE.md rule 6). SQLite
stores are read with sql.js (WebAssembly) into memory, with their `-wal` file applied
(`src/logs/sqlite.ts`), so the newest rows are seen and the agent's database is never locked.
The WAL is applied the way SQLite does it:

- frames must pass the cumulative checksum and carry the header's salts;
- frames after the last commit are ignored;
- a commit that shrinks the database drops pages past its end;
- the WAL is read before and after the main file, and everything is read again if SQLite
  restarted the WAL in between.

The session-events cache also notices changes to the `-wal` file.

| Tool | Version checked | Adapter | Evidence | Capability |
|---|---|---|---|---|
| Claude Code | 2.1.330 (desktop) | `claudeCodeAdapter` | JSONL tool calls with the file before the edit | lines |
| Codex | CLI 0.61 to 0.171 | `codexAdapter` | JSONL rollouts (also `.jsonl.zst`) | lines |
| Copilot CLI | 1.0.117 | `copilotCliAdapter` | JSONL `apply_patch` calls | lines |
| OpenCode | 1.19.6 | `opencodeAdapter` | SQLite tool parts with diffs | lines (newer store layout: sessions only) |
| Cursor | agent CLI 2026.11.22 | `cursorAdapter` | SQLite hashes of AI-written lines | lines |
| Gemini CLI | 0.71.1 | none | not captured: Google sign-in for individuals was retired | none (see PROGRESS.md) |

## Claude Code

- **Where:** `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/<encoded cwd>/<session id>.jsonl`, plus
  subagent logs in subfolders. The folder name is the session's working directory with every
  non-alphanumeric character replaced by `-` (`E:\naur` becomes `E--naur`).
- **Records:** one JSON object per line, each with `cwd`, `sessionId` and `timestamp`.
  - An assistant record's `message.content` holds `tool_use` blocks: `Write {file_path,
    content}`, `Edit {file_path, old_string, new_string, replace_all}`, `MultiEdit {file_path,
    edits[]}`.
  - The following user record holds the `tool_result` (with `is_error`) and a `toolUseResult`
    whose `originalFile` is the file before the edit.
- **naur:** pairs each call with its result and rebuilds the whole file after the edit, so each
  added line's neighbours are known.
- **Not read:** `NotebookEdit`, because an `.ipynb` file stores cell source as JSON strings.

## Codex

- **Where:** `<CODEX_HOME or ~/.codex>/sessions/YYYY/MM/DD/rollout-*.jsonl`, and
  `archived_sessions/`. Older rollouts are zstd-compressed (`.jsonl.zst`).
- **Records:** `{timestamp, type, payload}`. `session_meta` and `turn_context` carry `cwd`.
  - **Codex 0.119 and later:** `event_msg` / `item_completed` with an item of type `FileChange`.
    Its `changes` map an absolute path to `{type: "add", content}`, `{type: "update",
    unified_diff, move_path}` or `{type: "delete"}`.
  - **Codex 0.61 to 0.70:** no `FileChange` items. Edits are `response_item` /
    `custom_tool_call` records named `apply_patch`, with the patch text in `input`.
- **naur:** a rollout with any `FileChange` uses those only, otherwise the `apply_patch` calls.
- **Not covered:** the ChatGPT desktop app's Work mode wrote no rollout in our test; its threads
  are in its own SQLite stores.

## Copilot CLI

- **Where:** `<COPILOT_HOME or ~/.copilot>/session-state/<session id>/events.jsonl` (also
  `session.db` and `workspace.yaml` next to it, not read).
- **Records:** `{type, data, id, timestamp, parentId}`.
  - `session.start` has `data.context.cwd`; `session.context_changed` has `data.cwd` and
    `data.gitRoot`.
  - Edits are `tool.execution_start` with `toolName: "apply_patch"` and the patch text in
    `arguments`, followed by `tool.execution_complete {toolCallId, success}`.
  - The patch format is the same as Codex's: `*** Begin Patch`, `*** Add File:`,
    `*** Update File:`, `@@` hunks.
- **naur:** an edit counts only when its completion says `success: true`. Only `apply_patch`
  is verified (the captured model, `mai-code-2-flash`, edits that way). Other models may use
  other edit tools: calls to tools whose names look like file writes are reported once per log
  as not read.
- **locate:** looks at `session.start` and every `session.context_changed`, so a session that
  moves into the repository later is found.
- **Seen in the capture:** the agent wrote one new file with CRLF line endings and edited
  others in place with LF. Both are handled.

## OpenCode

- **Where:** `<XDG_DATA_HOME or ~/.local/share>/opencode/opencode.db` (SQLite, WAL mode).
- **Tables read (1.19.6):**
  - `session(id, directory, …)`
  - `part(id, message_id, session_id, time_created, data)`, where `data` is JSON.
- **Tool parts:** `{type: "tool", tool, state: {status, input, metadata, time: {start, end}}}`.
  - `write`: `input {filePath, content}`.
  - `edit`: `input {filePath, oldString, newString}`, with a unified diff (context lines
    included) in `metadata.filediff.patch`.
- **Newer layout:** another OpenCode build on the maintainer's machine wrote a newer layout
  (`session_v2`, `session_message`, `session_part`), which version 1.19.6 refuses to open.
  - Its parts were not captured, so naur finds such a store (its `session_v2.directory`) but
    reads it as **session detection only**, with a warning.
  - Recapture with the build that writes it to add line support.
  - `capabilityOf(store)` says `sessions-only` for such a store, so `doctor` can show it. A
    store with both layouts is read in the older layout, with a warning.
- **Other tools:** only `write` and `edit` are verified. Parts of other tools whose names look
  like file writes (`patch`, `multiedit`) are reported once per store as not read.
- **Edit without diff:** an `edit` without a recorded diff counts only the lines of `newString`
  that are not in `oldString`.

## Cursor

- **Where:** `~/.cursor/ai-tracking/ai-code-tracking.db` (SQLite), written by the Cursor agent
  CLI (and the editor's agent).
- **Table read:** `ai_code_hashes(hash, source, fileExtension, fileName, requestId,
  conversationId, timestamp, model, createdAt)`. There is one row per line the agent added:
  - `fileName` is the absolute path;
  - `timestamp` is Unix milliseconds;
  - `hash` is `murmur3_32(repo-relative path + ":+" + normalise(line), seed 0)` in hex.
    `murmur3` reads the low byte of each UTF-16 code unit, and `normalise` is Cursor's own
    line normaliser. Both are ported in `src/logs/cursor-hash.ts` from the agent CLI's code
    and checked against the capture (every agent line of the captured `stats.ts` matches).
- **Not read:**
  - `tracked_file_content` (whole files) and `scored_commits`;
  - the JSONL transcripts in `~/.cursor/projects/<folder>/agent-transcripts/`, which hold
    only message text;
  - `~/.cursor/chats/**/store.db`.
- **Matching:** the hash has no neighbours, and the normaliser removes whitespace, quotes,
  commas and semicolons, so identical lines in one file share a hash. To keep the spec's
  caution about generic lines:
  - short lines (fewer than 4 non-space characters) are not matched by hash; like other short
    lines, they take the agent of a matched neighbour from the same commit;
  - a line whose text appears more than once in the file matches only if its nearest longer
    neighbour also matches. A person's copy of an agent line elsewhere stays theirs (tested).
  A person's copy of a whole block of agent code still cannot be told apart.
- **Path:** naur hashes with the path as Cursor recorded it (its spelling and case), and with
  its shorter suffixes. It is not verified whether Cursor hashes relative to the git root or to
  the workspace folder; the capture ran at the git root.
- **Only this repository's rows:** the database is shared by every project Cursor worked in,
  so rows are filtered to the repository's folder in SQL (both separators, any ASCII case).

## Gemini CLI

Not captured. Gemini CLI 0.71.1 was installed, but signing in with a Google account failed:
"This client is no longer supported for Gemini Code Assist for individuals", with a pointer to
Antigravity. Capturing needs a Gemini API key; until then naur has no Gemini CLI adapter.
Google Antigravity keeps its data in `~/.gemini/antigravity/` (protobuf files). It is not
among the tools the spec lists, so supporting it would be a separate decision.
