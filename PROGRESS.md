# Progress

One entry per build phase (spec section 22, Appendix B). Newest first.

## Phase 11: Report, badge, card and team view (5 December 2026)

### Built

- **`@naur/report`**: pure, deterministic renderers. The CLI gathers the data and writes files.
  - `badge.ts`: shields.io endpoint JSON (`schemaVersion`, `label`, `message`, `color`). Bands
    under 40% red, 40–59% orange, 60–79% yellowgreen, 80% and up brightgreen. The colour
    follows the rounded percentage the badge shows, so "40%" is never red. The `agent-share`
    metric ("agent-written") is a fact, not a grade, so it is always blue.
  - `card.ts`: the 1200×630 card in light and dark. It shows the repository, coverage, this
    week's change, streak, agent share and the naur logo, drawn in the same style as the social
    preview. System fonts only: no fonts, images or links to load. No file or function name
    unless `--show-hotspot`. Every text is escaped.
  - `treemap.ts`: a squarified treemap (Bruls, Huizing and van Wijk), pure and deterministic.
  - `html.ts`: the report, one file with:
    - the headline numbers;
    - a treemap of folders sized by risk (Σ weight × agent share) and coloured by coverage;
    - a hotspot table with search, a "written by" filter, a minimum debt and sortable columns;
    - the coverage-over-time chart (same-curve snapshots, baseline as a dashed line);
    - agent-written lines by tool;
    - the team section;
    - light and dark themes (the system's, plus a switch), and print styles.
    The treemap and the chart are SVG drawn when the file is written, so they show without
    the script. A Content-Security-Policy (`default-src 'none'`) forbids every request, so
    even a bug could not make one.
- **Team coverage** (`packages/core/src/team.ts`), sections 9.4 and 15.6:
  - `TeamFileSchema` (zod, schemaVersion 1): a member ID and the R of each agent-written
    region, rounded to 0.1. Nothing else.
  - Team coverage (one member with R ≥ 0.7) and two-person coverage (two members), weighted
    by risk.
  - With fewer than 3 members, only the repository total is shown.
- **Commands:**
  - `naur report [--out] [--open]`. The default is `.naur/cache/report.html`: the report holds
    your own numbers, and git ignores that folder. `--open` uses the system's opener (explorer,
    open or xdg-open) without a shell.
  - `naur badge [--metric]` writes `.naur/badge.json` and prints the README line for the GitHub
    remote.
  - `naur card [--theme] [--out] [--png] [--show-hotspot]`. PNG comes through
    `@resvg/resvg-js`, an optional dependency loaded only by `--png`. Without it, the command
    says how to add it.
  - `naur team share [--yes]` asks first, and says that git shows who committed the file.
  - `naur team view [--path]`.
  - All of them share one measurement with `naur status`, so the numbers agree.
- **One way to write files** (`writeNaurFile`):
  - Defaults must really be under `.naur/`: a `.naur` folder or file that is a link to
    elsewhere is refused.
  - `--out` goes outside the repository, or under `.naur/cache/`, so it can never replace
    `config.toml`, a team file or the badge.
  - A link at the final path is never followed.

### Decisions

1. **naur's own repository shows an `agent-written` badge** (the owner's choice). It is the
   shields.io check, and holds no personal data.
2. **Member IDs are random, not a hash of the email** (changed after review finding 3). The
   spec asks for a hash "salted per repo". But the salt (the repository ID) and every
   candidate email are public (git log), so such a hash can be reversed. A random ID per
   member and repository, kept in the personal data folder, cannot.
3. **People are counted by who committed their team file** (review finding 3).
   - A file not committed yet counts as the current user's.
   - Several files by one person (two machines) merge into one, keeping the best R.
   - Files added by hand do not unlock the per-folder view.
   - Emails are used only in memory, to group files, and never shown or stored.
4. `playwright-core` is a test-only dependency and downloads no browser: it drives the
   installed Chrome or Edge (`channel`).

### Acceptance criteria

| Criterion | Proven by |
|---|---|
| The HTML report makes zero network requests (headless browser) | `packages/cli/e2e/report-browser.test.ts`. The built CLI measures a small repository on two days and writes the report. Headless Chrome (playwright-core with the installed browser) opens it from `file://`. Every request is recorded through `page.route('**/*')`, and anything other than the file would be aborted. The test checks that the only request is the file itself and that there are no console or page errors. It also checks that the treemap and the chart drew, that the search narrows the table ("2 of 3"), that sorting reorders it, that the theme switch changes the colours and back, and that the print view hides the filters, all with nothing else requested. In CI a missing browser fails the test; GitHub's runners have Chrome. Also: `tests/no-network.test.ts` now runs report, badge, card (SVG and PNG) and team share and view with every network API trapped. |
| Badge JSON renders on shields.io (manual check) | Checked on 5 December 2026: shields.io rendered naur's own badge "agent-written: 67%" from the pushed branch (details under "Manual checks"). |
| Card snapshot tests for both themes | `packages/report/src/share.test.ts`: golden SVGs `__snapshots__/card-dark.svg`, `card-light.svg` and `card-hotspot.svg`. They were checked by eye as PNGs rendered with resvg. Other tests check that the card is 1200×630, that the SVG namespace is its only URL, that no file name appears without `--show-hotspot`, and that names are escaped. |

### Manual checks

- The report for naur's own repository (1,587 functions, 802 of them agent-written) took
  4.8 s. It was looked at in headless Chrome in both themes.
- Both card themes were rendered to PNG with resvg and looked at.
- **shields.io (acceptance criterion), 5 December 2026:** naur's own `.naur/badge.json`
  (`naur badge --metric agent-share`) was pushed on `phase/11-report`. Then
  `https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fnaur-dev%2Fnaur%2Fphase%2F11-report%2F.naur%2Fbadge.json`
  was opened. shields.io rendered the badge "agent-written | 67%": label on grey `#555`,
  message on its standard blue `#007ec6`, page title "agent-written: 67%". The README points
  the same badge at `main`.

### Facts verified (5 December 2026)

- **playwright-core 1.65.2** (its `types.d.ts`): `chromium.launch({ channel })` takes `chrome`
  or `msedge` to use an installed browser. `page.route`, the `request` event and
  `emulateMedia` work as the test uses them. No browser is downloaded.
- **@resvg/resvg-js 2.6.2** (its `index.d.ts`): `new Resvg(svg, { fitTo }).render().asPng()`.
  Its native code is in per-platform optional packages (`@resvg/resvg-js-<platform>`). The
  native-dependency guard in `tests/workspace.test.ts` now allows those, and only under the
  allowed optional package; a test covers this.
- **shields.io endpoint badge**: the JSON fields `schemaVersion`, `label`, `message` and
  `color`.

### Review (subagent) and fixes

The review found 13 issues; all are fixed (the 13th by the owner's decision).

| # | Finding | Fix |
|---|---|---|
| 1 | badge, team share and the default report path followed a link committed in `.naur/` and could overwrite any file | `writeNaurFile`: defaults must resolve under `.naur/`; links are never followed; tests with a junction and a file link |
| 2 | `team view --path` below 3 members showed one person's numbers | Refused below 3 people; test |
| 3 | The email hash could be reversed from git log; hand-made files counted as members | Random member IDs; people counted by who committed their file; tests |
| 4 | A token in the remote URL could reach the card and the report | Remote parsed with `URL`, user and password dropped; tests |
| 5 | `--out ..cache/x` inside the repository passed as "outside" | `isInside` with exact `..` handling; test |
| 6 | `--out .naur/config.toml` replaced naur's own files | In the repository, `--out` only under `.naur/cache/`; test |
| 7 | `card --png --out x.svg` wrote PNG bytes to an .svg file | The extension must match; test |
| 8 | `localeCompare` made the order depend on the locale | Code-unit order; test |
| 9 | "500 of 500" hid that the table was cut | The total is shown; tests |
| 10 | No golden file for the report | `__snapshots__/report.html` |
| 11 | Some public functions were untested | Tests for `openWithSystem` (injected spawn), `reportData`, `renderTeamView`, `percentText` and `writeNaurFile`; `readTeamFiles` is tested through real git |
| 12 | The shields.io check was not recorded | Checked and recorded under "Manual checks" |
| 13 | The default badge metric (`team-or-self`) can commit your own number | The owner chose `agent-share` as the default; spec sections 12.2 and 15.4 updated; test |

Found while building, and fixed:
- Folder names in the treemap are cut from the start ("…/cli/src/ui"), because the end is
  what tells folders apart.
- The six headline cards now fit on one row.

### Deferred

- The GitHub Action that updates the agent-share badge (Phase 13).

### Risks and things to watch

- **The badge default changed from the spec (decided by the owner).** The spec's default metric
  (`team-or-self`) fell back to your own coverage in `.naur/badge.json`, a file meant to be
  committed. That conflicts with CLAUDE.md rule 5 (no personal data in the repository). The
  default is now `agent-share`, and spec sections 12.2 and 15.4 say so. A `self` badge is still
  one flag away, with a warning.
- **Team files are committed.** git log shows who committed each one, so a teammate can match
  a file to a person by hand. naur's views never do. This is said when sharing.
- **The browser test needs Chrome or Edge.** GitHub's runners have Chrome; a runner image
  without it fails the test loudly in CI.
- **The mutation suite fails when run at the same time as the e2e tests on one machine.** Twice
  the JS fixture's prepare test failed that way. Run alone, it passed 7 of 7 both times.
  CI runs them in separate jobs.
- **A report of a large repository is large.** The hotspot table keeps the 500 functions with
  the most debt, and says how many there are.

## Phase 10: AI layer and explain drill (4 December 2026)

### Built

- **Engines** (`packages/ai`), section 17. Each engine is an `AiEngine` with a `complete()`
  call and a `destination` (where code goes), and every request goes through the gate below.
  - **APIs, plain fetch** (`api.ts`): Anthropic (messages API, default model
    `claude-sonnet-5-5`), OpenAI and any OpenAI-compatible endpoint (chat completions, JSON
    mode when asked), and Ollama (`/api/chat`, `/api/tags` for the installed models). Keys come
    from environment variables only.
  - **AI CLIs already installed** (`cli.ts`), used with the user's own login: Claude Code,
    Codex, Gemini CLI, OpenCode and GitHub Copilot CLI. Each one runs:
    - with no shell. An npm `.cmd` shim on Windows is read, and its JavaScript entry point runs
      with node, because cmd.exe would read quotes and `%` in the prompt;
    - in an empty temporary folder, never the repository;
    - with its tools off or read-only (flags below), and a timeout. On timeout or Esc the whole
      process tree is killed (a process group on POSIX, `taskkill /T` on Windows), and the call
      returns at once;
    - with the prompt under 24,000 characters (Windows' command line limit is 32,767).
    Text answers are asked between `<answer>` markers, so a banner a tool prints is never taken
    for the answer.
  - **Detection** (`detect.ts`) only looks at files: PATH, the usual install folders on each
    system, and `[ai].cli_paths`. Nothing is run. Ollama is asked over localhost only when AI
    is on and the provider is `auto` or `ollama`.
  - **`provider = "auto"`** (the new default) picks the most private engine available:
    Ollama, then Claude Code, Copilot CLI, Gemini CLI, OpenCode, Codex, then the Anthropic and
    OpenAI APIs. A custom endpoint is never picked automatically.
- **The gate and the audit log** (`gate.ts`), section 13:
  - nothing is sent unless `[ai].enabled` and `[ai].send_code` are both true;
  - the first time, the user confirms in a terminal, and the question names the engine and
    where the code goes. The consent records the engine and its destination: another engine,
    or the same one pointed elsewhere, asks again. Without a terminal, sending fails with what
    to do;
  - every request is logged to `ai-requests.jsonl` in the personal data folder: time, engine,
    model, purpose, bytes sent and received, ok. Never the content. A log that cannot be
    written is a warning, not a failed answer.
- **What the AI does** (`tasks.ts`), the uses section 17 allows:
  - **explain drill** (section 10.4): a rubric from the real code (purpose, inputs, outputs,
    edge cases), cached by content hash in the personal data folder, then a 0–3 grade of the
    user's explanation. The explanation is sent between markers as data. Under 10 characters
    scores 0 with no request. A model's long text or long lists are cut, not rejected;
  - **AI hints**, with a filter that drops any hint naming a line, a number or code; the
    structural hint is used instead;
  - **"why this matters"** after a wrong spot-the-bug answer;
  - **`naur explain <region>`**: an explanation to read (ID, `file:function` or a unique
    name). It refuses while a drill is open.
- **Explain drills in a session:**
  - opt-in (`[drills].explain`), and only with the AI layer on;
  - only for regions that had an objective drill in the last 7 days and are not due again:
    they are extras, at most a fifth of a session, never the first drill, and never in place
    of a due or new region's objective drill;
  - the review is `subjective: true`, `gradedBy: "ai"`, rated 0 → Again, 1 → Hard, 2–3 →
    Good, Hard with a hint, never Easy. The card keeps its due date: an AI grade never pushes
    the next objective drill away;
  - the time recorded is the user's, measured before grading.
  - UI: typed answer (Enter submits, Tab hint, Ctrl+S skip, Esc stops a slow AI request or
    quits); a paste's line breaks become spaces; a failed grading keeps the text to retry.
    `--plain` has the same flow.
- **Tools that keep prompts never see a planted bug.** Gemini CLI, OpenCode and Copilot CLI
  save each prompt in a session history, with no documented way to turn it off. With them, the
  hint on a spot-the-bug drill is the structural one and "why this matters" is skipped
  (CLAUDE.md rule 2). Claude Code runs with `--no-session-persistence` and Codex with
  `--ephemeral`.
- **`naur doctor --ai`**: AI on or off, the engine and where it sends code (or why none can be
  used, such as a missing `[ai].model`), send_code, the consent, every engine on this machine
  (where it was found, or which key variable, never the key), and the last 30 days of the
  audit log in counts and sizes. `--json` too.
- **`naur mcp`**: naur as an MCP server on stdio (JSON-RPC 2.0, protocol 2025-11-25 and older),
  so agents use naur with their own model. Tools:
  - `naur_status`, `naur_due` and `naur_region` (who wrote a function, its risk and recall);
  - `naur_explain_quiz_start` and `naur_explain_quiz_record`: the agent asks the user to
    explain a function in the chat and grades it. Saved as `gradedBy: "agent"`, subjective,
    never Easy, keeping the due date, against the card as it is when recorded. Only for
    functions with a recent objective drill that are not due.
  - No tool can return a planted bug: the server does not load the drill engine or the mutant
    cache. While a drill is open, every function detail is refused.
  - Anything that is not a JSON-RPC request gets Invalid Request (-32600); a failed handler
    gets Internal error.
- **Background prepare** now starts only from naur's own entry point (`bin/naur.*`), never
  from a test runner or another program that loaded naur as a library.

### Decisions (approved by the owner before the build)

1. **The installed AI CLIs are engines**, next to the four API providers the spec lists.
2. **An MCP server in this phase**, so agents can use naur.
3. **Agents may run explain quizzes** (subjective, graded by the agent, never objective).
4. **Ollama is probed over localhost only with AI on**, or by `naur doctor --ai` with AI on.

### Acceptance criteria

| Criterion | Proven by |
|---|---|
| With AI disabled, a test proves no network call happens across every command except the explicit publishing commands | `tests/no-network.test.ts`. Every command runs in a real repository of agent-written code, with an Anthropic key in the environment. In the test process, every way to the network is trapped and recorded: fetch, http/https/http2, `net.connect`, `net.Socket#connect` (every TCP and TLS connection), tls, UDP, and DNS (callbacks and promises). Every program started is recorded (spawn, exec, execFile, fork and their sync forms), so no AI CLI runs either. A guard fails when a command is added without being covered. A second test runs naur as its own process with a preload, passed on through NODE_OPTIONS, that records any network use in every Node process naur starts. That covers `status`, `doctor --ai`, `drill --plain` and the background `prepare` the drill starts; the test waits for that to finish. There is no publishing command yet. |
| Explain reviews are stored with subjective: true and never rated Easy | `packages/cli/src/drill/engine-ai.test.ts`: each grade 0–3, answered instantly (which would be Easy for an objective drill), is saved with `subjective: true`, `gradedBy: "ai"` and never rating 4. With a hint, a score of 3 is Hard. `packages/core/src/scheduler.test.ts` tests `explainRating`. `packages/cli/src/mcp/server.test.ts` proves the same for agent-graded quizzes (`gradedBy: "agent"`). |

### Facts verified (4 December 2026)

- **Claude Code** (code.claude.com docs, CLI reference): `-p`, `--output-format json` (answer in
  `result`), `--tools ""` (no built-in tools), `--disallowedTools`, `--system-prompt`,
  `--model`, `--no-session-persistence`.
- **Codex** (its source, `codex-rs/cli` and `exec` argument definitions): `exec --sandbox
  read-only --skip-git-repo-check --ephemeral --color never -o FILE -m MODEL`, the prompt as
  an argument.
- **Gemini CLI 0.71.1, OpenCode 1.19.6, Copilot CLI 1.0.117** (their `--help`, run on this
  machine): Gemini `-p`, `--approval-mode plan`; OpenCode `run`, `--agent plan`, `-m`; Copilot
  `-p`, `-s`, `--no-color`, `--deny-tool`, `--model`.
- **Ollama API:** `/api/tags` lists `models[].name`; `/api/chat` with `stream: false` answers
  `message.content`; `format: "json"` asks for JSON.
- **MCP 2025-11-25:** stdio transport with one JSON-RPC message per line; `initialize`
  negotiates the version; `tools/list` and `tools/call` with `content` and `isError`. The
  official SDK was not used: its server pulls in web-server dependencies naur does not need.
- **Cursor CLI** was not added: its documentation pages redirected elsewhere and its flags
  could not be verified.

### Review (subagent) and fixes

The review found 19 issues; all are fixed.

| # | Finding | Fix |
|---|---|---|
| 1 | A `base_url` from a committed config could receive the Anthropic or OpenAI key | Those engines ignore `base_url`; a custom endpoint gets only `NAUR_AI_KEY` and is never picked by auto; the consent question and doctor show where code goes; remote Ollama is not called local; test |
| 2 | Consent was per repository, not per destination | It records engine and destination; a change asks again; test |
| 3 | CLI tools keep prompts on disk, so a planted bug could be saved there | Claude Code `--no-session-persistence`, Codex `--ephemeral`; tools that keep prompts never get mutated code; tests |
| 4 | A timeout left the tool's children running and could hang on their pipes | Whole tree killed, call settles at once; grandchild test |
| 5 | MCP: a non-object message crashed the handler; rejected replies were lost | -32600 for anything not a request, -32603 for a failed handler; test |
| 6 | MCP quiz recorded against the card from quiz start | The current card is read when recording; test |
| 7 | The explain share formula let the first drill be explain | One in five, never first; test |
| 8 | An explain drill could replace a due region's objective drill, and push its due date | Explain only as extras from regions not due; due date kept (drills and MCP); tests |
| 9 | Esc did not stop a slow grading; a paste's newlines were dropped | Esc aborts grading and hints; line breaks become spaces; UI test |
| 10 | A CLI banner could be taken for the answer | Answers between `<answer>` markers; test |
| 11 | Auto order put Codex (read-only sandbox, can still read files) before tools with no tools | Codex last among the CLIs; documented below |
| 12 | A long rubric or grade was rejected | Text and lists cut to fit; test |
| 13 | Rubrics (AI output for this user) were cached in the repository | Moved to the personal data folder; test |
| 14 | The no-network test missed http2, raw sockets, UDP, some DNS calls, exec and fork, and child processes | All trapped; a subprocess test with a preload covers the background prepare |
| 15 | Missing tests: aiContext, doctor --ai with AI on, platform helpers, runProgram, consent, explain with AI on, drill consent | `ai/context.test.ts`, `commands/phase10.test.ts` (explain through a stand-in Claude Code, drill consent, doctor --ai off and on), `index.test.ts` |
| 16 | No proof that MCP never returns a planted bug | Test: the server cannot load the drill engine or mutant cache, and every tool's answer is checked |
| 17 | An audit log write error failed a good answer | Warned, not thrown; test |
| 18 | `naur explain` worked during a drill | Refused while the drill lock exists; test |
| 19 | Explain time included the AI's grading time | Measured before grading; test |

Found while fixing, and fixed:
- In a test run the drill started a background prepare with the test runner as the script.
  Background prepare now starts only from naur's own entry point.
- With a specific provider set, Ollama was still probed. Now only for `auto` or `ollama`.
- doctor --ai said "none available" when an engine was found but not usable (OpenAI with no
  `[ai].model`). It now says what to set.

### Real run with the installed AI CLIs (5 December 2026, with the owner's OK)

In a throwaway repository with one agent-written function, naur's real engine code ran each
task (explain, rubric, grading a good and a weak explanation, a hint) through the AI CLIs on
the owner's Windows machine. Then `naur doctor --ai` and `naur explain` ran through the CLI.

| Tool | Result |
|---|---|
| GitHub Copilot CLI 1.0.117 (npm) | **Works.** Explain 21 s, rubric 12 s, grades 10–12 s, hint 17 s. A good explanation scored 3, a weak one 1. The hint pointed at the condition without naming a line. `naur explain` took 14 s end to end; the audit log held sizes only. |
| Gemini CLI 0.71.1 | naur's part works after fix 2 below. Then the owner's Google login failed: "This client is no longer supported for Gemini Code Assist for individuals". This is an account matter: logging in another way (an API key) or updating Gemini CLI should fix it. |
| OpenCode 1.19.6 | OpenCode fails before any request: "Database is not empty and has no session table". That is OpenCode's own local database on this machine; naur did not touch it. |
| Claude Code, Codex, Ollama | Not installed here. Still tested only with stand-ins. |

Fixed from the run (each with a test):
1. **npm shims that start a native program** (OpenCode's npm package ships an `.exe`) were
   refused. They now run that program directly, still with no shell. npm's shims also name
   `"%dp0%\node.exe"`, the Node they prefer: that is never taken for the tool.
2. **Gemini CLI turns plan mode off and refuses to run headless in an untrusted folder.** naur
   adds `--skip-trust` (in `gemini --help` for 0.71.1), which trusts only the current folder for
   that run: naur's empty temporary folder.
3. **VS Code's `copilot` launcher on PATH was taken for Copilot CLI**, and `auto` picked it. It
   is now skipped; when it is all there is, `doctor --ai` says to install Copilot CLI
   (`npm install -g @github/copilot`).
4. Tools' error messages showed terminal colour codes (`[91m`). They are removed.
5. The consent question said "OpenCode (CLI)'s AI service"; it now says "OpenCode's AI service".

### Deferred

- **A real run with Claude Code, Codex, Ollama and the paid APIs**: not installed or no key on
  this machine.
- **Cursor CLI** as an engine (flags not verifiable yet).
- The README does not describe the AI layer, `naur explain` or `naur mcp` yet.

### Risks and things to watch

- **Codex's read-only sandbox can still read files.** It runs in an empty folder, but its read
  commands can reach the rest of the disk. It is last among the CLIs in `auto`.
- **CLI flags change.** The AI CLIs release often; a renamed flag shows as a failed request
  with the tool's own message. `naur doctor --ai` shows which tool is used.
- **Spec additions**: CLI engines, `naur mcp`, agent-graded quizzes (`gradedBy`), the
  `[ai].provider` default `auto`, `[ai].timeout_seconds` and `[ai].cli_paths`. Section 17 lists
  four providers; it should be updated to match.
- **Tools that keep prompts** (Gemini CLI, OpenCode, Copilot CLI) still get the real code for
  grading and hints on non-spot-the-bug drills, as with any engine. Users who do not want code
  in those histories should pick another engine.

## Package rename: the CLI is `naur-cli` on npm (4 December 2026)

- **Why.** Publishing `naur` failed with `403 Forbidden: Package name too similar to existing
  packages nan, nano, nats, vaul, tar`: npm blocks new unscoped names close to popular ones.
  Nobody else can publish `naur` either.
- **Decision (the owner's).** An unscoped name without a slash: `naur-cli`. It was free, and
  `naur-cli@0.0.1`, a placeholder with only a README, was published from the owner's account to
  hold it. The real first release must be a higher version (0.0.1 cannot be reused).
- **What changed.**
  - The CLI package `packages/cli` is named `naur-cli`; its command is still `naur` (the
    `bin` field), so every `naur …` command stays the same.
  - Users install it with `npm install -g naur-cli`, or run it with `npx naur-cli …`.
  - The root dev dependency, the mutation test's import, the workspace naming test (which now
    also checks the `naur` command) and the Changesets "fixed" group use the new name.
  - The spec (header, section 23, contributor mode, Phase 16, Appendix D) and CONTRIBUTING.md
    say `npx naur-cli`. The libraries keep the `@naur/*` scope, which the npm organisation
    `naur` now owns.

## Phase 9: Scheduler and drill terminal UI (3 December 2026)

### Built

- **FSRS scheduling** (`packages/core/src/scheduler.ts`), section 11, with ts-fsrs 5.4.2 (the
  FSRS-6 model) and its default parameters:
  - `ratingFor` (section 10.5):
    - a wrong answer is Again;
    - a partial answer, a hint, or more than 2× the user's median time for that drill type is
      Hard;
    - a correct answer is Good;
    - correct with no hint in under half the median is Easy (never for explain drills).
    The median is 60 s until the user has reviews of that type.
  - `reviewCard` converts a stored card to a ts-fsrs card and back. A test replays a history
    through both and gets the same stability, difficulty and due date.
  - Short-term learning steps are off: a code drill never comes back minutes later in the same
    session.
- **Forgetting curve.** `retrievability` is now FSRS-6 with ts-fsrs's default decay
  (w[20] = 0.1542). naur keeps the exact time, so R falls through the day; ts-fsrs counts whole
  days.
- **Partial forgetting** (section 7.1):
  - A card keeps one 8-hex hash per non-blank line of the code it was learned on, never the
    code itself.
  - When the region's content hash changes, the similarity s (Dice over those line hashes)
    multiplies R. The last review and the due date move back together, so stability is kept.
    Below s = 0.3 the card resets.
  - `measure` applies this to the stored card on every run, so `status` and `drill` agree. A
    card is saved with its new code only when the region is drilled.
- **Session builder** (`packages/core/src/session.ts`):
  - due cards by w × share × (1 − R), then new agent-written regions by risk, up to
    `new_per_day` minus those started today;
  - each region gets the drill type furthest below its share of the 60/20/20 mix, among the
    types it has;
  - the session fills the time budget, using the user's median time per drill type.
- **Stores:**
  - cards are schema 2: FSRS state, due date, scheduled days, learning step, content hash and
    line hashes;
  - coverage snapshots are schema 2 and record their curve (`fsrs-4.5` or `fsrs-6`);
  - both migrate from version 1, and the file is backed up first;
  - the current card is the last one appended, not the newest `lastReview`, because partial
    forgetting moves `lastReview` back.
- **Drills for a session** (`packages/drills/src/session-drills.ts`):
  - every drill type a region can have right now: spot the bug, call path (callers or branch)
    and predict the output, with received values from the mutant cache;
  - scoring of each answer into correct, partial or wrong;
  - a structural hint per drill type and mutation class ("Look closely at the comparisons"),
    never the line or the value.
- **`naur drill`** (`--minutes`, `--type`, `--region`, `--plain`; the global `--no-color` and
  `NO_COLOR`):
  - **Drill lock** (section 10.6): `active-drill.lock` in naur's data folder. It is written
    under a temporary name and hard-linked into place, so it never appears half-written. A
    lock whose process is gone is replaced; a live one refuses a second session; only the
    owner removes it.
  - **Background prepare** (section 11): `naur prepare --sessions 3` starts detached at the
    beginning of every session, unless one is still running (recorded in `prepare.json`,
    validated with zod, stale after 6 hours).
  - **Saving:** each answer saves its review and the updated card at once, so quitting keeps
    them.
  - **End of session:** saves the session and a coverage snapshot (the same fields as `naur
    status`, including baseline and agents), and shows the coverage change since the first
    snapshot of the day.
  - **Streak:** a day counts only for a finished session with at least one answer.
  - **Time budget:** starts at the first drill, not on the start screen. A drill already on
    screen when time runs out can still be answered.
- **Terminal UI** (`packages/cli/src/ui/App.ts`, ink 8 with React 19), section 15.2:
  - start, drill, feedback and end screens, as approved in the plan's mockups;
  - syntax highlighting from a small lexer per language (`drill/highlight.ts`), which never
    needs the code to parse, so a mutant highlights like the original;
  - keys: ↑/↓, Enter, Space (choose all), 1–9, Page Up/Down (code on option screens), h, s,
    q, Esc and Ctrl+C.
  - Several keys in one input chunk (a held arrow key, a paste) all count. The handler works
    from the latest state, not the state it was created with.
  - Fits the terminal:
    - every line is cut by terminal columns (wide characters count two);
    - the call, question, options and hint wrap instead of being cut;
    - long functions scroll, with a "⋮" row where lines are hidden;
    - the frame always leaves one row spare, so terminals do not clear and flicker on each
      redraw.
  - **Written without JSX.** It uses `createElement`, because Node's type stripping (`pnpm
    naur`, the bin tests) cannot load `.tsx`. ink and React load only when `drill` runs.
  - **Errors:** a failed save (a full disk) ends the UI with the error, so the terminal is
    restored and the lock released.
- **`--plain`** (`drill/plain.ts`): the same engine as plain lines for screen readers. Nothing
  is redrawn and no symbol carries meaning. Answers are typed: a line number or option
  numbers, plus h, s and q. When input ends, the session is saved.

### Decisions (approved by the owner before the build)

1. **ts-fsrs 5.4.2 (FSRS-6), not 6.x (FSRS-7).** ts-fsrs 6 needs Node 24; naur supports Node
   22.18 and up.
2. **node-pty is a dev dependency for tests only.** It is never shipped, so CLAUDE.md rule 7
   holds for naur itself. pnpm is allowed to run its build script (`pnpm-workspace.yaml`):
   macOS and Windows use its prebuilt binaries, and Linux compiles it (CI's Ubuntu runners
   have the compiler).
3. **Coverage snapshots record their forgetting curve.** The weekly change compares only
   snapshots made with the same curve, so the switch from FSRS-4.5 to FSRS-6 shows no fake
   jump.
4. **Cards keep line hashes, never code**, for partial forgetting.

Also added: `@xterm/headless` (pure JavaScript, test-only), so the terminal test reads the
screen as a user sees it; and `string-width` 8.3.0 (the version ink already uses), for widths
in terminal columns.

### Acceptance criteria

| Criterion | Proven by |
|---|---|
| An end-to-end test drives a full session through a pseudo-terminal and checks the reviews and coverage change recorded | `packages/cli/e2e/drill-pty.test.ts`. The built CLI runs `naur drill` in node-pty at 80×24, in a fresh repository of agent-written TypeScript, with naur's data folder in a temporary home. A headless terminal emulator keeps the screen. The test finds the planted line by comparing the code on screen with the file, answers the first spot-the-bug drill right and the next wrong, answers the other drill types, and finishes the session. It checks: `reviews.jsonl` (one per answer; right is Good or Easy, wrong is Again); `cards.jsonl` (schema 2, with line hashes); `sessions.jsonl` (completed, with the drill count); the coverage snapshot (curve `fsrs-6`, coverage above 0); the end screen ("0.0% → x%", "+x% today", "Streak 1 day"); that the lock is gone; that the working tree is unchanged; that `naur status --json` now shows the same coverage; and that background prepare started and finished. Two more runs prove `--plain` through a pipe (no escape codes) and `--no-color` (no colour codes in the terminal). |
| Retrievability falls correctly over simulated time (property test) | `packages/core/src/scheduler.test.ts`. Over 300 random cards and review histories (more than 3,000 checks), R is 1 at review, never rises as time passes, stays above 0, and equals ts-fsrs's own `get_retrievability` at every whole day. R(S, S) = 0.9, and a hand-calculated curve test is in `scoring.test.ts`. Partial forgetting gives exactly s × R at the time it is applied, and again at later times when applied to the stored card as `measure` does. |
| The UI renders correctly at 80 columns | `packages/cli/src/ui/App.test.ts`. Every screen of a session (start, each drill type, its feedback, end, quit) is compared with a golden file at 80×24, and so are a 40-line function at the top and scrolled, a 60×16 terminal, and a long call with long options (wrapped, nothing cut, scrollable with Page Down). Each frame must fit the width in terminal columns and leave a row spare. `App.color.test.ts` renders with colour forced on and checks the text is the same once colour codes are removed. `drill/plain.test.ts` has the golden `--plain` transcript. |

### Facts verified

- **ts-fsrs** (npm registry and the package's CHANGELOG, 2 December 2026): the latest is 6.0.1,
  which requires Node 24 and uses FSRS-7 by default. 5.4.2 requires Node 20 or later and keeps
  the `fsrs()` / `createEmptyCard` / `next` API with FSRS-6.
- **ts-fsrs 5.4.2 internals** (read from its source):
  - `get_retrievability` counts whole days (`Math.floor`) and rounds R to 8 decimals;
  - `default_w[20]`, the decay, is 0.1542.
- **ink 8.0.0:** it needs React 19.3 and Node 22. Its input parser hands one key at a time to
  `useInput`, several per chunk (read from `build/components/App.js`).
- **node-pty 1.1.0:** its prebuilt binaries cover darwin and win32 only, so Linux builds it from
  source. It works on Windows through ConPTY (checked on this machine).
- **Node type stripping does not load `.tsx`** (`ERR_UNKNOWN_FILE_EXTENSION`; checked).

### Review (subagent) and fixes

The review found 16 issues; all are fixed.

| # | Finding | Fix |
|---|---|---|
| 1 | Time on the start screen used up the budget | The budget starts at the first drill; the session record starts there too |
| 2 | Skipping every drill earned a streak day | Completed only with at least one answer |
| 3 | `naur drill --no-color` kept colours (the global option took the flag) | The drill uses the global option; e2e test |
| 4 | Keys after Enter in the same chunk were dropped | Screens change synchronously; busy only while saving; test |
| 5 | A failed save crashed the UI with the terminal in raw mode | Errors end the UI cleanly (`exit(error)`), and the lock is released |
| 6 | Frames could be taller than the terminal; sizes forced to at least 40×16 | Rows budgeted exactly (scroll markers counted, one spare); real terminal size; long-function and 60×16 goldens |
| 7 | Long calls and options were cut with "…"; widths counted code points | Wrapped, never cut; widths in terminal columns (`string-width`); golden |
| 8 | The prepare PID file was read without zod | `prepare.json` with zod and schemaVersion, stale after 6 hours |
| 9 | Background prepare started only when this session's drills were unprepared | Starts at every session unless one is running |
| 10 | The lock could be stolen while being written | Written under a temporary name and hard-linked into place; race test |
| 11 | Drill snapshots had no baseline or agents | The same snapshot as `naur status` |
| 12 | A generic `Error` | `DrillSessionError` |
| 13 | Public functions with no direct test; `plannedDrills` unused | Tests added (`processAlive`, `shownCode`, `isDue`, `daysUntil`, `regionLiteralAssertions`, `regionAssertions`, all of `format.ts`); `plannedDrills` removed |
| 14 | The partial-forgetting test claimed "later" without checking it | A test of R = s × R at later times, applied as `measure` does |
| 15 | The 80-column tests were narrow (no colour, scrolling or small terminals) | Colour, scrolling, 60×16, wrapping and Page Down tests; `--plain` and `--no-color` e2e runs |
| 16 | A misleading comment in `measure` | Corrected |

Found while building, and fixed:
- On predict-output and call-path screens the arrows move between options, so a long function
  could not be read. Page Up and Page Down now scroll its code.
- The test suite's default timeout is now 20 s. Tests that start processes passed alone but
  took over 5 s when the whole suite ran in parallel on Windows.

### Deferred

- The follow-up question "Which test would catch it?" (built in Phase 7) is not asked in the
  session yet.
- AI hints and the explain drill (the AI phase); `naur card` (the end screen only points to it).
- No automated test makes a save fail to check that the UI ends with the error. The code path
  was checked by reading only.
- No end-to-end test changes a drilled function's code and checks the lower R in `status`.
  Partial forgetting is tested in core and wired into `measure`.

### Risks and things to watch

- **Every R and coverage value shifts once.** FSRS-6 forgets more slowly than FSRS-4.5
  (R after a year at S = 30 days: 0.67, not 0.51). Old snapshots keep their `fsrs-4.5` label,
  and the weekly change needs a week of new snapshots before it shows again.
- **node-pty compiles on Linux.** If a CI image lacks a compiler, `pnpm install` fails there.
- **Background prepare keeps running after the drill ends.** It uses half the cores until the
  next 3 sessions are verified, and a second start is refused while one runs.
- **The lexer is not a parser.** Unusual syntax (nested template strings, Rust raw strings with
  `#`) may be coloured wrongly; this is only cosmetic.

## Phase 8: Call graph, call-path and predict-output drills (2 December 2026)

### Built

- **Imports** (`packages/core/src/imports.ts`, `packages/lang-*/queries/imports.scm`):
  - `parseImport` reads one import statement per language:
    - JS/TS `import` and `require`;
    - Python `import` and `from … import`, relative ones included;
    - Go imports with aliases;
    - Rust `use` groups, aliases and globs, and `mod x;`;
    - Java imports, `import static` and globs;
    - C# `using`, `using static` and aliases.
  - `createModuleResolver` maps a module to the repository files it names, or "external":
    - JS/TS relative paths with extensions and `index` files;
    - Python dotted and relative modules (also under `src/`);
    - Go packages under the `go.mod` module path;
    - Rust `crate::`, `self::`, `super::` and crate names. `crate::` is the crate the file
      belongs to (its nearest `Cargo.toml`), so workspaces with several crates work.
      Crate roots (`lib.rs`, `main.rs`, `tests/*.rs`, `src/bin/*.rs`) and `mod.rs` own their
      folder for `mod x;`;
    - Java classes and packages;
    - C# namespaces, from the namespaces each file declares.
  - Lookups use indexes built once, not a scan of every file.
- **Call graph** (`packages/core/src/callgraph.ts`), section 10.3. Each call is resolved to
  exactly one region, or marked external (certainly not ours) or ambiguous (dropped).
  - **Plain calls** `f()`:
    - a parameter or local of the caller named `f` shadows everything (new `scope.scm`
      query per language);
    - then the same file (a nested function only from inside its parent; a method only
      from its own class, and only in Java and C#);
    - then a name imported by name (a default import is ambiguous: its local name says
      nothing about the export);
    - then the same package (Go and Java folders, C# namespaces), then glob imports;
    - then a name unique in the whole repository: exactly one function of that name in the
      same language (TS and JS count as one), not nested in another function; in Java and C#
      a method too, since a bare call may reach an inherited one. Two or more: ambiguous.
      Never for a name the language defines itself (Python built-ins such as `compile`, Go's
      predeclared functions such as `max`, JS globals such as `parseInt`, Rust's prelude
      such as `drop`), nor for a lowercase Go function in another package (unexported);
    - otherwise external.
  - **Calls with a receiver:**
    - `this.f()` / `self.f()`: a method of the caller's own class in the same file;
      otherwise the only method of that name in the repository (same language), else
      ambiguous;
    - `super.f()`, `base.f()` and unknown receivers (`x.f()`) are always ambiguous, or
      external when no region has the name;
    - a qualifier bound by an import (`u.parse`, `Util.format`, `money.Total`) resolves in
      that module, and for a class import, in that class only;
    - a capitalised class (`Money.create`) only in this file, package or glob imports;
    - Rust paths (`crate::util::f`, `super::f`, `self::f`, `shop::money::f`) through the
      module resolver.
  - **Rust macros.** tree-sitter keeps macro arguments as plain tokens, so the call query
    captures the argument text and `callsInMacroArgs` reads the calls in it (strings
    blanked; `x.trim()` has an unknown receiver; paths are kept).
  - The graph records callers (outside tests), calls from tests, ordered callees and each
    region's resolution share. It replaces Phase 6's temporary fan-in, and test-gap now uses
    calls from test files.
- **Literal assertions** (`packages/core/src/literal.ts`, `assertions.ts`,
  `packages/lang-*/queries/literal-asserts.scm`):
  - literals in every language: numbers with suffixes and `_`, strings (escapes, raw strings,
    Go backticks, C# verbatim), booleans, null per language and lists;
  - not read, so never asked: interpolated strings, Python triple-quoted strings, and
    Go/Rust/Java/C# single-quoted literals (chars, runes, lifetimes);
  - an assertion is a call with literal arguments compared with a literal (`expect(f(1)).toBe(2)`,
    `assert f(1) == 2`, `assert_eq!(f(1), 2)`, `assertEquals(2, f(1))`, `Assert.Equal(2, F(1))`,
    Go `if got := f(1); got != 2` and testify's `assert.Equal(t, 2, f(1))`), found in test files only and cached with the regions;
  - test names follow the runner (`describe > it` for vitest and jest, the function name
    elsewhere), so a failing result can be matched to its assertion.
- **Received values.** `prepare` reads, for each killed mutant, what the tested call returned,
  from vitest, jest and pytest failure messages, and stores it in the mutant cache as JSON per
  assertion (`received`). Values, never source text. `receivedFor` reads them back through a
  zod schema.
- **Predict-output drill** (`packages/drills/src/predict-output.ts`): "What does this call
  return?", with the call and the function's code.
  - Decoys: received values first, then type-aware near misses (numbers keep the expected
    value's decimals).
  - All options, the right one too, are written the same way, so none stands out by its
    spelling.
  - Options are compared by value (`6`, `6.0` and `+6` are one answer); exactly one is right.
  - No drill without 3 distinct decoys (booleans, null, `""` and `[]`), or when the
    function's own code shows the call.
- **Call-path drill** (`packages/drills/src/call-path.ts`):
  - "Which of these functions can call X directly?" (choose all): X's real callers and
    non-callers from the same folder. A function with any call by X's name that is not
    resolved to a different region is never a decoy.
  - "What does X call first when Y is true?" (choose one): an `if` whose block starts with
    one resolved call. Functions called before the block or in the condition are never
    decoys; one-line branches are skipped.
  - Only when at least 90% of the calls made inside X are resolved (decided: to a region or
    certainly external).
  - Labels add the file, then the line, when two options would read the same.
  - Scoring: the exact set is correct; some right options and no wrong one is partial; any
    wrong option is wrong.
- **Caches.** The regions cache (version 4) adds calls with qualifiers, imports, namespaces,
  locals and assertions. Its fingerprint includes every query and the full source of the
  import, literal and assertion logic (`IMPORT_LOGIC`, `LITERAL_LOGIC`, `ASSERTION_LOGIC`),
  so any change rebuilds it.

### Decisions (approved by the owner before the build)

1. **Method calls.** Only plain calls and `this`/`self` calls could use a name-based
   fallback; calls on unknown receivers are dropped.
2. **The 90% rule** counts the calls made inside X.
3. **No predict-output drill without 3 distinct decoys.** Received values come only from
   vitest, jest and pytest, the runners whose failure messages print them.

### Globally unique names (decided by the owner, 2 December 2026)

Section 10.3 resolves names "same module first, then imported modules, then globally unique
names". The review removed the last step because, in TS, JS, Python and Rust, a name that is
neither defined nor imported in a file cannot refer to another module's function. The owner
chose to keep all three steps, so the global step is built (see Built above). Built-ins are
excluded, and so are unexported lowercase Go functions outside their package. Without that,
the fixtures' Go `max(a, b)` and Python `compile(...)` would become wrong edges, Go's below
95% precision. Only those two fixture calls changed with the step; every other label is the
same.

### Acceptance criteria

| Criterion | Proven by |
|---|---|
| Call graph precision of at least 95% on fixtures (no wrong edges); unresolved calls are dropped, not guessed | `packages/cli/src/measure/callgraph.test.ts` over `fixtures/callgraph/<lang>/` for all 7 languages. Every call site is labelled by hand in `expected.json` (a region, or "drop"), with repeated calls on one line keyed `#2`. The test requires: no call site missing or extra; no wrong edge (precision 100%); every "drop" dropped; every expected edge found. The fixtures hold the traps: library methods sharing our names, the same name in two modules, renamed, namespace and default imports, unknown receivers, shadowing parameters and locals, `super`/`base`, globals named like our classes (`Buffer.from`), builtins (`compile`, `max`), nested functions, relative subpackage imports, a Rust workspace path, calls inside Rust macros, `mod.rs` and `super::`. |
| Every predict-output drill has exactly one correct option and at least 3 distinct decoys | `packages/drills/src/predict-output.test.ts`: over 1,000 drills across all 7 languages and every kind of literal, each option is read back as a literal of that language; exactly one equals the expected value, no two are equal, and there are at least 3 decoys. Values without 3 near misses are refused. An end-to-end test builds a drill from an assertion parsed from a real test file and cached received values. `tests/mutation/prepare.test.ts` proves received values are recorded for TS, JS and Python on real runs. |

### Facts verified

- Failure message formats, from real runs captured in `fixtures/test-results` (scrubbed):
  vitest 5.1.2 (`expected -6 to be 6`) and pytest 9.0.3 (`assert -6 == 6`). **Not verified
  on a real run:** jest's `Expected:` / `Received:` lines in `failureMessages`. Its test uses
  a hand-written message, because no fixture uses jest; capture one when a jest fixture is
  added. Go, Cargo, Maven and .NET print the values
  in free text that differs per assertion library, so they give no received values.
- Grammar node and field names for every query (`imports.scm`, `literal-asserts.scm`,
  `scope.scm`) were checked against each grammar's real syntax tree; all compile, and the
  fixture tests run them.

### Review (subagent) and fixes

The review found 23 issues; all are fixed.

| # | Finding | Fix |
|---|---|---|
| 1 | Rust calls inside macros other than `assert_eq!(f(x), …)` were missed or misread | Macro argument text is captured whole and read by `callsInMacroArgs` |
| 2 | The globally-unique step made wrong edges | Removed, then restored by the owner's decision with built-ins excluded (see above) |
| 3 | Parameters and locals named like a function made edges | `scope.scm` per language; nested functions handled |
| 4 | `super.f()` / `base.f()` resolved to the parent's method by name | Always ambiguous |
| 5 | A named import of a class matched any method of the module | Class filter on the imported name |
| 6 | Python `from . import util` in a subpackage | Resolved relative to the package |
| 7 | Rust `crate::` always meant the root `src/`; `mod` from `tests/*.rs` looked in the wrong folder | Crates per `Cargo.toml`; crate roots own their folder |
| 8 | A capitalised receiver matched a class anywhere in the repository | Only this file, package or glob imports |
| 9 | Default imports resolved to the module's function of the same local name | Ambiguous |
| 10 | Fixtures did not cover these shapes, and repeated calls on a line hid each other | Trap files in every language; `#2` keys |
| 11 | The 90% test passed for the wrong reason (the target had no callers) | The target now has a caller; a positive control too |
| 12 | The correct option kept the test's spelling (`6_000`) and stood out | Written like the decoys |
| 13 | Float near misses printed `0.30000000000000004`; char literals and triple-quoted strings were read as strings; the function's code could show the answer | Decimals kept; those literals refused; such drills refused |
| 14 | Cached values were read with `z.json()` | `LiteralValueSchema` and `receivedFor` |
| 15 | The cache fingerprint missed helper functions | Full logic sources in the fingerprint |
| 16 | Java `import static` was ignored | Imported names skip the receiver rule |
| 17 | A decoy could call X through an external-judged call | Any call by X's name that is not a resolved edge elsewhere excludes it |
| 18 | Two options could read the same (overloads in one file) | Labels add the line |
| 19 | A function called in the branch condition could be a decoy, or "first" | Excluded; one-line branches skipped |
| 20 | Choosing a wrong option next to a right one scored partial | Scored wrong |
| 21 | Methods called only through a receiver now look untested (test gap) | Documented below as a risk |
| 22 | `splitCallee` broke on quotes in arguments | Quote-aware scan |
| 23 | Call graph and `prepare` did repeated linear scans | Indexes |

### Deferred

- The drill session UI that asks these drills: Phase 9.
- Received values for Go, Rust, Java and C#: their messages depend on the assertion library.
- Python and JS methods called through `self.x.method()` or a typed receiver stay
  ambiguous; type inference is out of scope.

### Risks and things to watch

- **Test gap for methods.** A method that tests call only through a receiver
  (`cart.total()`) is ambiguous, so it counts as untested and its risk rises. Phase 6 matched
  names and overcounted instead. Watch real repositories for methods flagged as untested.
- **The global step can still make wrong edges** in TS, JS, Python and Rust. When a file
  calls a name it neither defines nor imports (a callback field, a global from a script tag,
  a monkey-patched name), and the repository has exactly one function of that name, the
  call links to it. Parameters, locals and built-ins are excluded; anything else is not.
  Watch real repositories for drills that name a caller that cannot reach the function.
- **Rust macro text** is read with a regex: a macro whose arguments are not Rust expressions
  (a DSL) can produce calls that resolve by name if a function of that name is in scope.

## Phase 7: Mutation engine and spot-the-bug drill (2 December 2026)

### Built

- **Operators** (`packages/core/src/mutation.ts`): the twelve operators of section 10.1, each
  with an ID, class and difficulty.
  - Every language has the eleven common operators.
  - Go and Rust also have the error-handling check flip: Go's `err != nil` flips, and Rust's
    `?` is removed.
- **Where operators apply.** Each `packages/lang-*/queries/mutations.scm` is a tree-sitter
  query whose capture names are operator classes. The node and field names were checked
  against each grammar's real syntax tree. Plugins now fill `mutators` and the new
  `mutationQuery`.
- **Mutation engine** (`packages/drills/src/mutate/engine.ts`): every single-change mutant of
  a region, in source order.
  - **Exclusions.** No mutant is made inside:
    - logging calls (`console.*`, `logger.*`, `System.out.*`, `fmt.Print*`, `println!` and
      others);
    - assertions (`assert*`, `expect(...)` chains, `assert_eq!`, Python `assert`);
    - strings or comments.
  - **Mutants read like code a person would write,** so their look gives nothing away:
    - a removed call takes its whole line with it; Python gets `pass` only when its block
      would otherwise be empty;
    - an off-by-one change adds parentheses only when precedence needs them;
    - returned zero values are written the natural way: `0`, `""`, `false`, `nil` and
      `None`; in Rust also `String::new()`, `Vec::new()` and `None`. When there is no
      natural form, Go falls back to `*new(T)` and Rust to `Default::default()`.
  - **Validity.** Mutants that would not parse are dropped.
  - **IDs** are `operator:start:end:variant`, relative to the region. They hold no source
    text.
- **Runner** (`packages/drills/src/runner/`):
  - **`worktree.ts`.** `git worktree add --detach` into `<OS temp>/naur-wt-*`.
    - Repository hooks and Git LFS downloads are switched off for the checkout.
    - Uncommitted and untracked files are copied in, and deleted files removed.
    - Installed dependencies are made available without exposing the user's folders to
      writes:
      - every `node_modules` (at the root and next to each tracked `package.json`) becomes a
        real folder holding one link per package, so tool caches (Vite's `.vite-temp`) land
        in the worktree;
      - workspace packages link to the worktree's own copy, so tests import the mutant;
      - `.venv` and `venv` are linked whole.
    - Every link is recorded in the worktree and removed before
      `git worktree remove --force`, so the folders behind the links are never followed.
    - The worktree record also holds its owner's PID. `prepare` first removes worktrees whose
      owner has exited (crash cleanup), but never those of a run that is still going.
  - **`process.ts`.**
    - Programs are found on PATH (PATHEXT on Windows).
    - `.cmd` and `.bat` tools run through `cmd.exe`; an argument cmd.exe would interpret
      (quotes, `%`, `&`, `|`…) is refused.
    - Node runners run as `node <package bin>` from the project's own `node_modules`, with
      the manifest validated by zod.
    - Output is decoded as a stream.
    - A timeout or Ctrl+C kills the whole process tree.
  - **`results.ts`.** Parsers for every format:
    - JUnit XML (vitest, pytest, Maven surefire, Gradle);
    - jest `--json`;
    - `go test -json`;
    - TRX;
    - cargo's text output.

    Golden tests use real captured output (`fixtures/test-results`, scrubbed). A pytest
    `<error>` (a fixture or collection error) rejects a mutant; an error in other runners is
    an exception thrown in the test, which kills it.
  - **`verify.ts`.** `TestSession` runs the related tests with structured output. It writes
    nothing outside the worktree and makes no network requests (rule 4):
    - vitest runs without its caches;
    - jest keeps its cache in the worktree;
    - pytest runs with `-p no:cacheprovider` and `PYTHONDONTWRITEBYTECODE`;
    - Cargo builds into the worktree's `target` (a `CARGO_TARGET_DIR` the user set is
      overridden);
    - Maven runs `-o`, Gradle `--offline --no-daemon`, Cargo `--offline`, and Go uses
      `GOPROXY=off` with `-count=1`;
    - .NET restores once from the local NuGet cache only (`--source <global packages>`, with
      NuGet's audit off), then runs `dotnet test --no-restore`, without reusing build nodes
      or the shared compiler.
  - **`runMutant`** writes the mutant over the worktree copy and puts the original back in a
    `finally`. Each write gets a strictly later modification time, so an incremental build
    always recompiles.
  - **Classification:**
    - **killed** when a test fails;
    - **rejected** for a build or collection error, a test that could not run, or a timeout;
    - **survived** when every test passes;
    - plus **no-tests** when the run ran none.
- **Mutant cache** (`.naur/cache/mutants/<region>.json`, zod-validated).
  - It is keyed by a hash of the region's exact text, because mutation IDs are offsets into
    it.
  - It holds the baseline result, the sorted passing test names (for decoys) and, per tried
    mutant, its ID, verdict and sorted failing tests. It never holds mutated text; the mutant
    is rebuilt from the original source when needed.
  - Failed or empty baselines are retried after a day, and regions where no mutant was caught
    after a week.
- **Spot the bug** (`packages/drills/src/spot-bug.ts`):
  - **Prompt.** The mutated region with no diff, and the question "One line in this function
    is wrong. Which one?".
  - **Answer key.** Kept in memory: the changed lines, the original and mutated lines, the
    tests that caught the bug, and the follow-up "Which test would catch it?". The follow-up
    has the real failing test and three passing tests from the same suite.
  - **A removed line** counts as found when the user points at a line on either side of the
    gap.
  - **Difficulty** follows card stability (new cards get easy operators).
  - **Unverified drills** come only for untested regions, only with
    `drills.allow_unverified`, and they say so.
  - **Drill IDs** are random.
- **`naur prepare`** (`--sessions`, default 3; `--jobs`, default half the cores; `--json`):
  - takes agent and mixed regions by debt, `session_minutes` drills per session;
  - skips regions already prepared for the same text, regions no test reaches, and files
    that are not valid UTF-8;
  - runs baselines, then up to 8 mutants per region until 3 are killed;
  - follows `[tests].related_only`;
  - uses `[tests].command` only for the languages of the runner it names; other languages
    use detection;
  - on Ctrl+C, stops the runs and removes every worktree.
- **Rust test calls.** The Rust call query also finds calls inside macro arguments
  (`assert_eq!(clamp(...), 1)`). Without it, every Rust function looked untested, because
  tree-sitter keeps macro arguments as plain tokens.
- **CI.** A new `mutation-fixtures` job runs `pnpm -w test:mutation` with
  `NAUR_REQUIRE_TOOLCHAINS=1`.
  - It sets up Python with pytest, Go, Java 21 with Maven, .NET 9 and Rust, and downloads the
    fixtures' dependencies first.
  - It runs on Ubuntu for every run, and also on Windows for pull requests and `main`.
  - `ci-required` now needs it.

### Acceptance criteria

| Criterion | Proven by |
|---|---|
| Every operator has tests per applicable language showing it produces exactly one change | `packages/drills/src/mutate/engine.test.ts`, 21 tests. For each language, one snippet uses every operator the language supports. The test checks: the exact expected changes; that every mutant differs from the original token by token in one contiguous run inside its span and its region; and that the mutant parses. Exclusion snippets show that logging calls, strings, comments and assertions get no mutants. |
| The user's working tree is byte-identical before and after prepare | `tests/mutation/prepare.test.ts`, for all 7 languages. It compares, before and after: the sha256 of every file outside `.git/` and `.naur/` (links recorded, not followed); `git status --porcelain`; and the list of entries in the linked `node_modules`, which must gain no `.vite-temp` (the TS fixture has a `vitest.config.ts`). `worktree.test.ts` also proves the folders behind links survive removal, and that repository hooks never run. |
| No mutated source text appears on disk after prepare | The same test rebuilds every tried mutant in memory and searches for its changed line with the neighbouring lines. It searches the repository (with `.git` and `.naur`), the data folder's home, and every file in the OS temp folder written since the test started (worktrees, `jest_*`, `go-build`, reports). It also checks that no worktree is left, in git's records or on disk. |
| At least one killed mutant per tested region, all 7 languages | The same test covers TypeScript and JavaScript (vitest), Python (pytest), Rust (cargo), Go, Java (Maven, JUnit 5) and C# (xunit). Every tested region ends `verified`. The TS fixture has two source files, so two jobs run at once. The test passed on the maintainer's Windows machine in 214 to 271 s, with Go 1.27.4, Rust 1.100.1, Maven 3.9.16 on JDK 21, .NET 9.0.321, and Python 3.11 with pytest 9.0.3. In CI it runs in `mutation-fixtures`. |

### Deviations, and why

- **One worktree per job, not per mutant** (approved before the build).
  - The job creates its worktree once, restores the original file after each mutant, and
    removes the worktree when the job ends.
  - A fresh checkout and cold build per mutant would make Rust, .NET and Java drills take
    minutes each.
  - Mutated text is still only ever inside the temp worktree.
  - Risk: files a test writes (snapshots) carry over between mutants.
- **A small XML scanner instead of fast-xml-parser.** It avoids six transitive dependencies.
  Golden tests on real output cover it.
- **jest `--json` instead of jest-junit.** No extra package is needed in the user's project.
- **Argument swap.** Types are not known, so it swaps two literals of the same kind, or two
  plain names. Typed languages reject a wrong swap when they compile it.
- **Related tests.** vitest, jest and go run related tests only. pytest, Maven, Gradle, dotnet
  and cargo run the full suite, as section 10.1 allows.
- **TypeScript mutants are not type-checked.** vitest does not type-check, so a mutant that
  would not compile under `tsc` can still be "killed" at runtime (section 10.1 says type
  errors reject). **Open question for the owner.**

### Review (subagent) and fixes

The review found 20 issues. Each is fixed and tested unless the table says otherwise.

| # | Finding | Fix |
|---|---|---|
| 1 | jest's transform cache kept mutated modules in OS temp | `--no-cache` and a cache folder in the worktree |
| 2 | Tools wrote into the user's `node_modules` through the link (Vite's `.vite-temp`); workspace packages pointed at the user's unmutated code; nested `node_modules` were missing | `node_modules` is mirrored per package; workspace packages link to the worktree; every `package.json` folder gets its `node_modules`. Test with a `vitest.config.ts` fixture. |
| 3 | dotnet restored from the network | Offline restore from the local NuGet cache, audit off, then `--no-restore` |
| 4 | `git worktree add` ran repository hooks and LFS downloads | `core.hooksPath` to an empty path, LFS filters off. Tested with a `post-checkout` hook. |
| 5 | The "no mutant on disk" search missed most of temp | Searches every temp entry written during the test, with a context window |
| 6 | Parallel jobs, Windows and `process.ts` were untested | Two-file TS fixture; Windows in the CI matrix; `process.test.ts` (PATH, PATHEXT, tree kill, cancel, streamed UTF-8, cmd.exe quoting) and helper tests |
| 7 | The mutant cache holds operator and location, which section 10.1 allows but section 10.6 warns about; drill IDs could be traced back | Drill IDs are now random. **The cache format is an open question for the owner.** |
| 8 | Unnatural mutant text gave the answer away | Natural removals, zero values and `+ 1` (see Built). TypeScript type-checking is open (see Deviations). |
| 9 | The cache key ignored whitespace while IDs are offsets; failed baselines blocked a region forever | Exact-text hash; retry after a day or a week |
| 10 | Gradle daemons and MSBuild nodes stayed running; one failed close skipped the others; Ctrl+C left runs going | `--no-daemon`, no node reuse, closes run in parallel with errors kept, and Ctrl+C cancels and cleans up |
| 11 | One failed job abandoned the others; a second `prepare` could delete a live worktree | `Promise.allSettled`; owner PIDs |
| 12 | One configured command was used for every language; `related_only` was ignored; cmd.exe quoting was unsafe | The command applies only to its runner's languages; `related_only` is honoured; unsafe arguments are refused. **Open: config arguments such as `go test -exec` can start programs (rule 6 allows config).** |
| 13 | A user-set `CARGO_TARGET_DIR` sent mutated builds outside the worktree | Overridden to the worktree's `target` |
| 14 | Report discovery could pick up committed XML files | Only `target/surefire-reports/TEST-*.xml` and `build/test-results/*/TEST-*.xml` |
| 15 | Parser edge cases: split UTF-8, out-of-range entities, `>` in attributes, pytest errors, jest exiting 1 with no related tests | All fixed; `--passWithNoTests` for jest and vitest |
| 16 | Files that are not UTF-8 would be rewritten lossily | Strict decoding; such files are skipped and reported |
| 17 | `nodePackageBin` read JSON without zod | zod schema |
| 18 | Coarse file timestamps could hide a mutant from incremental builds | Strictly increasing modification times |
| 19 | Captured outputs showed the time-zone offset | Offsets replaced. The cargo layout shown is cargo 1.100's real output, and the README says so. |
| 20 | Test-name order varied between runs | Names are sorted before caching |

The first CI run (PR #10) then found a bug on macOS. When the test command's folder and the repository root were spelled differently (`/var` and `/private/var`), naur mapped the folder outside the worktree and ran the tests in the user's own files, so mutants went unseen. Both paths are now compared as real paths (`worktreeFolder`), and a folder outside the repository maps to the worktree root, never the user's tree. On Windows the same tests compared short (`RUNNER~1`) and long path spellings; they now compare real paths.

### Deferred

- The drill terminal UI and `active-drill.lock` (Phase 9).
- Predict-output decoys from killed mutants (Phase 8).
- The scheduler queue: `prepare` orders regions by debt until Phase 9 adds due cards.
- A network-stubbed test for `prepare` (section 13, rule 1), with the Phase 16 security
  review.

### Risks and things to watch

- **Offline runs need cached dependencies.** naur never fetches (rule 4). If a project's
  Maven, Gradle, Cargo or NuGet dependencies are not in the local cache yet, its runs are
  rejected and its regions end as "tests fail without any change". `naur doctor` should
  explain this (Phase 16).
- **Python editable installs** (`pip install -e`, src layout) point the linked `.venv` at the
  user's source. Tests then import the unmutated code, so mutants survive. naur writes
  nothing there, but such regions get no verified drills.
- **pytest and jest plugins** can still make network requests on their own.
- **Windows builds are slow.** The Rust and .NET fixture runs take most of the 214 to 271 s.
- **The Windows CI leg is new.** Watch its first run.

## Phase 6: Risk, coverage, status and doctor (1 December 2026)

### Built

- **Formulas in `@naur/core`** (pure, no I/O):
  - `risk.ts`: `riskWeight` = log2(1+loc)·(1+a·churn)·(1+b·fanIn)·(1+c·testGap), with the
    weights from `[risk]`.
    - `churnNorms` divides by the nearest-rank 95th percentile and caps at 1. When the 95th
      percentile is 0 (fewer than 5% of regions changed), a changed region gets the cap.
    - `fanInNorms` is log2(1+n) over the repository maximum.
  - `retrievability.ts`: the FSRS power curve R = (1 + 19/81·t/S)^-0.5, so R(S, S) = 0.9.
  - `coverage.ts`:
    - coverage and human baseline (null, never 0, when there is nothing to measure);
    - agent share and high-confidence share;
    - hotspots ranked by w·share·(1−R), with ties broken by code-unit order (not the
      locale);
    - breakdowns by file and by directory.
  - `store.ts`: zod schemas for the `cards`, `reviews`, `sessions` and `coverage` JSONL
    records.
    - Every record has `schemaVersion`; times must be ISO 8601 with a zone.
    - Migrations run step by step, and a record from a newer naur is refused (exit 2).
    - Unreadable lines are reported, never fatal.
    - Keys are written in sorted order.
  - `stringifyConfig`, which round-trips through `parseConfig`.
  - `RegionExtractor.analyse`: regions and another query's captures from one parse, with
    compiled queries cached.
- **Measuring a repository** (`packages/cli/src/measure/`):
  - **Scanning.** Vendored and built folders are excluded at any depth: `node_modules`,
    `dist`, `build`, `target`, `vendor` and `*.min.js` (section 7.1). This applies on top of
    `[scan].ignore`. Generated files (`@generated` or `DO NOT EDIT` in the first 10 lines)
    have no regions. Test files are excluded from the measured regions, but their calls count
    for the test gap.
  - **Regions and calls** for all seven languages, cached in `.naur/cache/regions.json`. The
    cache is keyed by content hash and by a fingerprint of the naur version, the queries and
    `min_region_loc`.
  - **Attribution** with every `[attribution]` setting wired in.
  - **Churn.** One `git log --first-parent -p -U0 --since=<90 days>` call, with fixed `a/` and
    `b/` prefixes, so `diff.noprefix` and `diff.mnemonicPrefix` cannot break parsing.
    - Each hunk is carried forward through later commits and uncommitted changes to today's
      line numbers.
    - Renames are followed.
    - A pure deletion counts only for the region it lies inside.
    - The parsed history is cached per HEAD in `.naur/cache/churn.json`.
  - **Fan-in and test gap**, simple version (see Deviations).
  - **Retrievability** from `cards.jsonl`, or from the authoring prior (section 9.2):
    - It applies to a human region where the `git config user.email` user authored at least
      half the non-blank lines.
    - The card starts at the latest git **author** time (kept by rebases), with
      `author_prior_stability_days`.
    - Uncommitted lines count as the user's, written now.
  - **Speed.** Parsing (in-process) and git blame (child processes, one per core, between 4
    and 16 at once) run in parallel. `.naur/cache/.gitignore` (`*`) keeps the caches out of
    commits even before `naur init`. `naur status --verbose` prints each step's time.
- **The git runner uses `node:child_process`** instead of execa. This saves about 250 ms of
  start-up on every command, and execa is no longer a dependency.
- **Personal stores** (`packages/cli/src/stores.ts`) live in `<data-dir>/naur/<repo-id>/*.jsonl`.
  A migrated file is backed up as `<file>.v<n>.bak` before it is rewritten.
- **Commands:**
  - `naur status`:
    - text as in section 15.1, and `--json`;
    - `--min` exits 3 when coverage is below it, and says on stderr when there was no
      agent-written code to check;
    - `--path` is resolved through symlinks, short names and letter case; risk is still
      normalised over the whole repository;
    - exit 5 when there is nothing to measure, exit 4 outside a repository;
    - a coverage snapshot at most once an hour, never for `--path` views;
    - streak in local days, which stays alive until a whole day passes without a session;
    - weekly change against the latest snapshot at least 7 days old;
    - `NAUR_NOW` fixes the time.
  - `naur init`:
    - detects languages, test commands and agent logs;
    - writes `.naur/config.toml` and adds `.naur/cache/` to `.gitignore`, after
      confirmation;
    - the question goes to stderr;
    - `--yes` skips the question; with no terminal and no `--yes` it exits 2 and writes
      nothing;
    - an existing config is kept;
    - if git already ignores the folder through any rule (`git check-ignore`), `.gitignore` is
      left alone.
  - `naur doctor`:
    - shows the repository, config state, whether the cache is ignored, and the data folder;
    - shows each attribution source: session logs per agent, with their count and capability
      (lines or sessions only);
    - shows agent lines per evidence source and the high-confidence share;
    - shows test command health: detected, and whether the program can be started (PATH and
      PATHEXT). Tests are never run;
    - lists problems;
    - `--fix` only adds the `.gitignore` entry; an invalid config exits 2 after the report.
  - `naur config get [key]` and `naur config set <key> <value>`:
    - dotted keys, own keys only;
    - values as JSON or a comma list;
    - `set` validates the whole file before writing `.naur/config.toml`.
- **Packaging.** The CLI depends on all seven language packages. The e2e test packs them and
  runs the installed `naur status --json` on a Python repository.

### Acceptance criteria

| Criterion | Proven by |
|---|---|
| Formula unit tests with hand-calculated values, including both worked examples in section 8 | `packages/core/src/scoring.test.ts` covers: 16.876289 → "16.9" and 2.584963 → "2.6"; p95 normalisation, including p95 = 0; fan-in; R(S, S) = 0.9; coverage 11/18; baseline 0.6; hotspots and breakdowns. `phase6.test.ts` checks real weights by hand (11.632333 and 9). |
| Same input gives byte-identical `--json` | `phase6.test.ts` "gives byte-identical --json…": cold, warm, and cold again after deleting `.naur/cache`, all with `NAUR_NOW`. The performance test compares cold and warm on 59,250 lines. |
| `naur status` on 50,000 lines: under 10 s cold, under 2 s warm | `tests/status-performance.test.ts`, timed on the Linux CI runner (the standard runner in section 21.2). It runs the real CLI as its own process on 59,250 lines in 250 files with 153 commits in the churn window. **Not yet seen passing on Linux; the first CI run is the proof.** On the maintainer's Windows machine (`NAUR_PERF=1`), warm is 1.8 s but cold is 14.6 s. A single git process costs about 130 ms to start there, and git blame takes 12.9 s of the cold run. |

### Deviations, and why

- **Fan-in and test gap match calls by name**, because the call graph arrives in Phase 8 (the
  phase asks for a temporary simple version).
  - Fan-in is the number of distinct calling regions (or a file's top-level code) outside test
    files that call the region's name. A constructor is called by its class name.
  - Test gap is 0 if a test file calls the name. It is 0.5 if a test file has the same stem as
    the region's file (`invoice.ts` and `invoice.test.ts`, `test_invoice.py`,
    `InvoiceTest.java`). Otherwise it is 1.
  - Common names (`get`, `run`) therefore over-count.
- **Churn counts first-parent commits.** A merged branch counts as one change, its merge diff.
  This keeps the line mapping exact, and dividing by the 95th percentile cancels the scale.
- **The human baseline weighs regions by w·(1−share)**, the human counterpart of w·share. For
  purely human regions, applying the coverage formula literally would give 0/0.
- **Authoring-prior cards stay in memory**, so `naur status` never writes `cards.jsonl`.
  Phase 9 decides whether the scheduler stores them.
- **`naur init --agents-snippet` is deferred to Phase 12**, which builds the snippet. Until
  then, commander rejects the flag (exit 2).
- **Status tells the user to run `naur drill`**, as section 15.1 shows. That command arrives in
  Phase 9.

### Review (subagent) and fixes

The review found 22 issues. They are fixed and tested unless the table says otherwise.

| # | Finding | Fix |
|---|---|---|
| 1 | Churn was dropped whenever p95 = 0 (most repositories) | A changed region gets the cap, 1. Test in scoring.test.ts. |
| 2 | `--path` failed when the working folder's spelling differs from git's top level (macOS /private, Windows short names, links) | Both sides go through `canonicalPath` |
| 3 | Generated and vendored code was not excluded (section 7.1) | `VENDORED_GLOBS` and `isGenerated` |
| 4 | Performance timed in-process, with three commits | Now times the CLI process, with 153 commits. See Acceptance criteria for the Linux caveat. |
| 5 | `diff.mnemonicPrefix` and `diff.noprefix` broke churn parsing | `--src-prefix=a/ --dst-prefix=b/`. Tested with both settings on. |
| 6 | A store from a newer naur exited 1 | `StoreVersionError` now exits 2 |
| 7 | `doctor --fix` writes `.gitignore`, which section 13.5 does not allow | Kept: the owner decided `--fix` may add the line (1 December 2026, see Risks) |
| 8 | The regions cache was not tied to naur or query versions | Fingerprint of version, queries, `min_region_loc` and the name rules |
| 9 | An invalid `lastReview` gave NaN coverage | ISO 8601 times in every store schema |
| 10 | The prior used committer time | Uses git author time |
| 11 | The init question went to stdout, which breaks `--json` | Now on stderr |
| 12 | Caches showed as untracked files before init | `.naur/cache/.gitignore` with `*` |
| 13 | Only five literal `.gitignore` lines were recognised | `git check-ignore -q .naur/cache` (any rule, but not naur's own nested file) |
| 14 | `--path` was case-sensitive on case-insensitive file systems | The on-disk case, through `canonicalPath` |
| 15 | Locale-sensitive hotspot ties | Code-unit order. The streak uses the local time zone on purpose (days as the user lives them). |
| 16 | The second worked example has fan-in ≈ 0, which `fanInNorms` gives only approximately | Recorded; the spec states it with "≈" |
| 17 | Public functions without tests | `phase6-units.test.ts` adds tests for the store backup path, `canRun`, `authoringTime`, caches, config keys and more |
| 18 | `config get constructor` printed "undefined" | Own keys only |
| 19 | The regions cache rewrote itself on every run when a file was unreadable | Rewritten only when an entry changes or goes away |
| 20 | `--min` passed silently with no agent-written code | Still exits 0, with a note on stderr |
| 21 | `--repo` at a missing path exits 2, not 4 | Kept: `naur mark` does the same, and a mistyped path is a usage error |
| 22 | The FSRS curve may change in Phase 9 | Recorded under Risks |

### Deferred

- `--agents-snippet` (Phase 12).
- Fan-in from the call graph, and direct-test detection (Phase 8).
- Storing prior cards, and ts-fsrs scheduling (Phase 9).
- Team coverage (Phase 11).

### Risks and things to watch

- **Spec conflict, decided by the owner (1 December 2026).** Section 14 lists
  `naur doctor --fix`, but section 13.5 and CLAUDE.md rule 1 allow `.gitignore` writes only
  during init. Decision: keep `--fix` as it is. It writes only the cache line, and only when
  the user passes the flag, which counts as their confirmation. Section 13.5 and rule 1 should
  name `doctor --fix` as a second allowed writer when the spec is next revised (Phase 16
  security review).
- **The cold-run budget depends on git blame speed.** It is unproven on Linux until CI runs,
  and it fails on Windows (14.6 s). If Linux also misses it, the next step is to blame only
  files whose blob changed since a shared cache (for example `naur prepare`), or to reuse
  blame across clones.
- **Phase 9 will replace the forgetting curve.** The curve here is FSRS-4.5 (decay −0.5).
  Current ts-fsrs uses FSRS-6, with a trainable decay of about 0.15. When Phase 9 switches,
  every R and all coverage.jsonl history shift. Check this then, and consider recording the
  curve in each snapshot.
- **Streaks use the local time zone**, so the same stores can give a different `streakDays`
  on machines in other time zones. This is deliberate.

## Phase 5: Agent logs: Cursor, Gemini CLI, OpenCode, Copilot CLI (30 November 2026)

### Built

- **Real captures first** (`fixtures/logs/`). Each tool was installed into a scratch folder
  (`E:\naur\agent-tools`), with no global install and no PATH change. Each got the same
  scripted task in its own scratch repository. The sessions were then anonymised:
  - **Copilot CLI 1.0.117:** `copilot -p … --allow-all-tools`; one `apply_patch` call, which
    wrote a new file with CRLF line endings.
  - **OpenCode 1.19.6:** `opencode run` with a free model, using its own data folder; `write`
    and `edit` tool calls. Your existing `opencode.db` was not touched: it has a newer
    schema that 1.19.6 refuses to open.
  - **Cursor agent CLI 2026.11.22:** `cursor-agent -p --trust --force`. Cursor's installer
    script was read first, then its package was unzipped instead, because the script would
    have added a folder to your user PATH.
  - **Gemini CLI 0.71.1:** installed but not captured (see "Gemini CLI" below).
- **`openSqlite` (`src/logs/sqlite.ts`)** reads SQLite through sql.js (WASM, no native code),
  read-only and in memory.
  - It applies the committed frames of the `-wal` file itself, because agents keep recent
    rows there.
  - A committed fixture (`fixtures/logs/sqlite/wal.db` and `.db-wal`) proves the WAL rows are
    read and that neither file is changed.
- **`copilotCliAdapter`** reads `~/.copilot/session-state/<id>/events.jsonl`:
  - `apply_patch` calls, which use the same patch format as Codex (the parser is shared);
  - an edit counts only when its completion says `success: true`;
  - the cwd comes from `session.start` and `session.context_changed`.
- **`opencodeAdapter`** reads `opencode.db`:
  - **Tool parts.** `write` and `edit`, using the edit's unified diff with context.
  - **Newer layout.** Stores with the newer layout (`session_v2`) are found but read as
    **session detection only**, with a warning.
- **`cursorAdapter`** reads `~/.cursor/ai-tracking/ai-code-tracking.db`. Cursor stores one hash
  per line it wrote.
  - **The recipe.** I worked it out from the Cursor agent CLI's own code:
    `murmur3_32(relpath + ":+" + normalise(line))`, with Cursor's line normaliser.
  - **Ported and verified.** The recipe is ported to `src/logs/cursor-hash.ts` and verified
    on every agent line of the captured file.
  - **Matching.** naur hashes current lines the same way to match them (`lineHashes` on
    `WriteEvent`, `hashedLines` on `SessionEvent`).
- **`capability: 'lines' | 'sessions-only'`** on every adapter, for `doctor` (Phase 6).
- **`packages/attribution/FORMATS.md`:** every tool's location, record shapes, version checked
  and limits.
- **Anonymisers:**
  - **Shared rules.** `fixtures/logs/scrub.ts` holds the rules, with per-agent allow-lists.
    The Phase 4 fixtures come out byte-identical.
  - **SQLite stores.** `anonymise-sqlite.ts` copies only the tables and rows an adapter reads,
    scrubbed column by column.
  - **Checks.** Every committed fixture was checked for user names, paths and emails.
- **`FINGERPRINT_ALGORITHM_VERSION` is 3**, so session-event caches are rebuilt.

### Acceptance criteria

| Criterion | Status |
|---|---|
| Each adapter has a real captured fixture and at least 95% accuracy on it | **Passed for Copilot CLI (54/54), OpenCode (59/59) and Cursor (71/71): 100% each.** `tests/session-logs-phase5.test.ts` builds one repository per tool from its capture and scores every non-blank line against hand labels (`expected-labels.json`). Each scenario: the agent's work committed without a trailer, with a line a person changed before committing; a later human commit editing an agent line (for Cursor, also adding a function that reuses one of the agent's lines); an uncommitted human edit. Without the logs each scores below 95% (tested). **Gemini CLI: not met. There is no capture, so there is no adapter** (see below). |
| A tool that does not store enough to attribute lines ships as "session detection only", and doctor says so | **Partly done:** every adapter reports a `capability`, which doctor shows in Phase 6. All three captured tools store enough for line attribution. OpenCode's newer store layout is session detection only until it is captured (tested). |

### Gemini CLI (blocked)

Gemini CLI 0.71.1 was installed, but signing in with a Google account failed: "This client is
no longer supported for Gemini Code Assist for individuals", pointing to Antigravity. You chose
to skip it rather than use an API key. The criterion says not to ship an adapter without a real
capture, so there is no Gemini CLI adapter, and `adaptersFor` returns nothing for `gemini-cli`.

**Proposed owner:** pick up when a Gemini API key is available (about an hour's work, following
the same pattern).

Google Antigravity, which you already use, keeps its data in `~/.gemini/antigravity/` as
protobuf files. It is not among the tools the spec lists, so supporting it would be a new
decision.

### Review (subagent) and fixes

The review found 13 issues. All are fixed or recorded. The tests are in
`src/logs/phase5-review.test.ts` and `src/logs/sqlite.test.ts`, plus the acceptance tests.

| # | Finding | Fix |
|---|---|---|
| 1 | A WAL commit that shrinks the database (VACUUM) made reading fail silently, dropping every WAL row | Pages past each commit's size are dropped. A real shrink fixture now gives the same rows as SQLite itself. |
| 2 | WAL checksums were not checked; a torn frame or a WAL restart between the two reads could mix generations | Cumulative checksums are checked (both byte orders), and so is the page size. The WAL is read before and after the main file, with a retry if it was restarted. Covered by tests for a bad checksum, stale salts, a torn tail and 64 KiB pages. |
| 3 | The session-events cache ignored the `-wal` file, so new rows in a running store were missed | The cache key includes the `-wal` size and mtime (cache schema 2) |
| 4 | Cursor matched short and duplicated lines by hash alone, so a person's later copy of `let total = 0;` was taken for the agent's | Short lines use the same-commit fill. A duplicated line needs a matching neighbour. A new fixture case covers it. |
| 5 | Cursor hashes were computed with git's path spelling, not Cursor's | Hashed with the path as Cursor recorded it, plus its suffixes (the subfolder-root case). Which root Cursor uses is unverified (recorded). |
| 6 | An OpenCode edit without a recorded diff counted every line of `newString` | Only lines not in `oldString` count |
| 7 | Edit tools other than the captured ones were skipped silently | Tools whose names look like file writes are reported once per log as not read (Copilot, OpenCode) |
| 8 | "Session detection only" was not visible on the adapter; a store with both OpenCode layouts ignored the newer one silently | `capabilityOf(file)` gives a per-store capability; a warning when both layouts are present |
| 9 | Cursor read every row of its shared database, for every project | Rows are filtered to the repository in SQL (both separators, any ASCII case) |
| 10 | Weak WAL tests | Replaced with exact-row tests generated by real SQLite (`make_wal_fixtures.py`) |
| 11 | Copilot found a session only from its first 20 records | Every `session.context_changed` is read |
| 12 | **Privacy:** opaque reasoning blobs and one tool-call ID passed the Copilot fixture scrub | Dropped whole, and the ID rewritten. The other fixtures are still byte-identical. |
| 13 | Lint false positives; an empty Copilot session ID | `biome-ignore` with reasons; the session folder name is used as a fallback |

### Deferred

- **Gemini CLI adapter:** blocked on an API key (see above).
- **OpenCode's newer store layout** (`session_v2`): session detection only until a capture
  from the build that writes it.
- **Other edit tools:** Copilot CLI tools other than `apply_patch`, and OpenCode tools other
  than `write`/`edit`. They are reported as not read; capture them with another model
  or build.
- **Wiring into commands:** `collectSessionEvents` still runs from no command, so the
  config's agents, sources and tolerance take effect in Phase 6 (`status`, `doctor`).
  `doctor` will show each adapter's capability then.
- **Cursor's hash root:** whether Cursor hashes relative to the git root or the workspace
  folder is unverified; naur tries the path's suffixes.

### Risks and things to watch

- **Copied blocks:** Cursor's line hashes carry no neighbours. A person's copy of a whole
  block of agent code in the same file, made after the session, cannot be told apart from the
  agent's. Single copied lines are handled.
- **Format churn:** every tool here changed its storage within months (Codex twice; OpenCode
  has two layouts in the wild). The fixtures pin today's formats; `FORMATS.md` lists what to
  recapture.
- **Installed tools to remove:** `E:
auragent-tools` (the CLIs, Cursor's package, OpenCode's
  scratch data) and `E:
aurcaptures` can be deleted. The Copilot and Cursor sign-ins stay
  in their tools' own settings until you sign out.
- **One capture per tool:** each capture is a single session from one model; another model can
  use different tools (finding 7).

## Phase 4: Agent logs: Claude Code and Codex (30 November 2026)

### Built

- **Real captures first, as the spec requires** (`fixtures/logs/`), before any parser was
  written:
  - **Claude Code 2.1.330 (desktop):** a real session's Write and three Edits in a scratch
    repository.
  - **Codex CLI 0.171.0-alpha.13.2** (`codex exec`, bundled with the Codex desktop app): one
    `FileChange` that adds one file and updates two.
  - **`anonymise.ts`:**
    - keeps every record's structure;
    - rewrites paths to `__REPO__` and IDs to fake IDs;
    - redacts every string not on an allow-list (prompts, reasoning, account IDs, tool
      output);
    - refuses to write output that still contains a personal marker.
  - The captured files before and after each session are kept byte-exact (`-text`, and
    excluded from Biome).
- **`claudeCodeAdapter`:**
  - **Locating logs.** Looks under `CLAUDE_CONFIG_DIR` or `~/.claude`, in
    `projects/<encoded cwd>/**/*.jsonl`. Candidate folders are the repository's own, its
    parents' and its subfolders' (agents are often started one level up). The `cwd`
    recorded in the log decides.
  - **Pairing.** Pairs each `tool_use` with its `tool_result`. Failed calls are skipped.
    Calls whose result is missing (the log ends mid-turn) are kept.
  - **Edits.** Rebuilds the whole file after Edit and MultiEdit from the result's
    `originalFile`, so neighbour fingerprints are exact.
- **`codexAdapter`:**
  - **Locating logs.** Looks under `CODEX_HOME` or `~/.codex`, in `sessions/**` and
    `archived_sessions/**`, for `rollout-*.jsonl` and `rollout-*.jsonl.zst` (zstd, read
    with `node:zlib`). Matches on the `session_meta` cwd.
  - **Changes.** `FileChange` items: `add` (whole file), `update` (unified diff hunks, with
    context lines) and `move_path`.
  - **Older rollouts.** Codex 0.61 to 0.70 (late 2025) has no `FileChange` items, only
    `apply_patch` tool calls holding `*** Begin Patch` text. Those are parsed too. A rollout
    with any `FileChange` uses only those, so no edit counts twice.
  - Checked against all 82 rollouts on the maintainer's machine (Codex 0.61 to 0.171).
- **NotebookEdit is not read.** An `.ipynb` file stores cell source as JSON strings, so its
  lines could never match. Notebook support is deferred.
- **`readJsonl`** streams a log read-only (rule 6). An invalid line (corrupt, binary, or the
  half-written last line) is skipped with a `LogWarning` (file and line); reading never
  fails. Records of the wrong shape are rejected by zod schemas, with a warning.
- **Matching (section 6.3):**
  - normalised lines;
  - 3-line fingerprints, plus the pair fingerprints below;
  - an event must be no later than the line's commit time plus `match_tolerance_minutes`;
    uncommitted lines always qualify; the earliest event wins;
  - a line a person changed matches nothing and stays human (step 7).
  - Matched lines are `session-log` with high confidence. That is also the result when a
    trailer agrees (priority 3).
  - **Step 7 for trailer commits.** In a commit whose work the logs explain (some of its
    lines matched), a line that has a trailer or bot label but no matching event was
    written or changed by a person before committing. It becomes human, with medium
    confidence and source `session-log`.
  - On Windows and macOS, events are found case-insensitively (`Src/App.ts` in a log finds
    the tracked `src/App.ts`).
- **`collectSessionEvents`** keeps only edits inside the repository and caches each parsed
  log in `.naur/cache/session-events.json`. The cache is keyed by path, size and modified
  time, and stores fingerprints only, never code.
- **The attribution cache** (schema 2) also stores each line's blame commit and time, so
  matching works on cached files without running blame again.
- **Windows paths:** drive-letter case, `\` and `/`, MSYS paths (`/e/naur`), `\\?\` paths,
  and case-insensitive comparison for Windows paths and on Windows and macOS.
- **Adapters from config:** `adaptersFor(config.attribution.agents)` returns the adapters
  that exist so far (Claude Code and Codex).

### Deviations from section 6.3, and why

| Spec | naur | Why |
|---|---|---|
| sha1(prev + cur + next) | also (prev + cur) and (cur + next); a line matches if any matches | A person editing the line next to an agent line would otherwise turn the agent line human too (tested). |
| trim trailing whitespace | trim both ends | Re-indenting agent code (a formatter run) should not make it human. |
| short lines are dropped from matching | a short line (`}`) takes the agent of a matched neighbour from the same blame commit within 3 lines | The agent wrote the closing brace of the block it wrote; without this, every agent function ends in a "human" line. |
| always 3-line context | an event line with a neighbour the log does not show also gets a fingerprint of the line alone | Real Codex hunks often have only a `}` as context. Without this, the edge line of a hunk cannot match once its other neighbour changes (seen in the captured session). Lines with both neighbours known still need them. |

### Acceptance criteria

| Criterion | Status |
|---|---|
| At least 95% line-level accuracy against a hand-labelled fixture repo built from the captured sessions | **Passed: 120 of 120 scored lines (100%), and each repository on its own is at least 95%.** `tests/session-logs.test.ts` scores two fixture repositories built from the captures (`make-log-repos.ts`). The labels (`expected-labels.json`) were written by hand. A second test shows the logs are needed: without them, each repository scores below 95%. The scenarios cover: <ul><li>agent work committed without a trailer (both agents), so only the log can attribute it;</li><li>a Codex commit with a trailer that also contains a line a person added (step 7);</li><li>a person's comment rewrite inside an agent commit;</li><li>later human commits, and uncommitted human edits of agent lines;</li><li>a human file that reuses an agent line word for word elsewhere;</li><li>an untracked human file.</li></ul> |
| Malformed or truncated log lines are skipped with a warning, never a crash | **Passed:** for both adapters, a real log with these lines inserted gives exactly the same events plus one warning per bad line (file and line number): invalid JSON, a record of the wrong shape, binary bytes, and a truncated last line. A missing or empty log, and an unreadable `.zst` file, give a warning and no events. A further test checks the log's bytes are unchanged after reading. |

### Facts verified (Appendix C: session log locations and formats, 30 November 2026)

- **Claude Code** matches section 6.2. Two additions:
  - the `toolUseResult.originalFile` field;
  - subagent logs in subfolders of the project folder.
- **Codex** matches section 6.2 for `codex exec` and app-server sessions. Two differences:
  - **Compressed rollouts:** older rollouts are compressed (`.jsonl.zst`), and archived ones
    live in `archived_sessions/`.
  - **ChatGPT desktop app:** its Work mode did **not** write a rollout. Its threads are in
    its own SQLite stores (`state_5.sqlite`, `thread_history_1.sqlite`), and it worked in
    its own folder (`Documents/Codex/<date>/<slug>`), not the selected project folder.
    Supporting that is left for Phase 5 or later (see Deferred).

### Review (subagent) and fixes

The review found 15 issues. All are fixed or recorded. The tests are in
`packages/attribution/src/logs/review.test.ts`, plus the acceptance and unit tests.

| # | Finding | Fix |
|---|---|---|
| 1 | **Privacy:** the committed anonymiser's forbidden-marker list held the maintainer's user name and local path | Markers are now derived at run time (OS user name, home folder, capture path, `NAUR_ANON_MARKERS`). Re-running gives byte-identical fixtures. |
| 2 | A line a person added to an agent commit with a trailer stayed agent/trailer (step 7) | Downgraded to human when the logs explain the rest of that commit; covered by a new fixture case |
| 3 | `+++`/`---` lines inside a diff hunk were taken for headers | Headers are only skipped before the first `@@` |
| 4 | A log path in another case (`Src/App.ts`) missed the tracked `src/App.ts` on Windows and macOS | Case-insensitive lookup on those platforms |
| 5 | Older Codex rollouts (0.61 to 0.70) have no `FileChange` items | `apply_patch` calls are parsed; verified against 82 real rollouts |
| 6 | The Claude capture ran from another project's cwd, which the anonymiser hides | Recorded as a known limit (Risks) |
| 7 | The accuracy test could not fail for Codex (the trailer alone scored 100%), and the scenario was narrow | Codex work is now committed partly without a trailer; new cases (step 7, a comment edit inside an agent commit, a human copy of an agent line); a test that every repository scores below 95% without logs |
| 8 | A one-line change without context could never match | Single-line fingerprint for event lines with an unknown neighbour |
| 9 | NotebookEdit lines can never match `.ipynb` JSON | Not read; recorded as deferred |
| 10 | The events cache did not notice parser or fingerprint changes | `algorithm` version in the cache; another version re-parses |
| 11 | MSYS paths were mapped on every platform; UNC paths came out wrong | MSYS only for Windows roots; `\\?\UNC\` and `\\server\share` become `//server/share` |
| 12 | Cache read or write errors would abort collection | Warn and carry on without the cache |
| 13 | Fixture scripts threw plain `Error` | `AnonymiseError`, `FixtureError` |
| 14 | Missing tests: cache store, subagent folders, `replace_all`, Write over a file, renames, failed changes, BOM, cache reuse with logs | Added; a BOM before the first record is now stripped |
| 15 | The zstd test would stop the test file loading on Node < 22.15 | The zstd use is guarded, and the test is skipped without it |

### Deferred

- **Wiring into commands.** `collectSessionEvents` and `attributeFiles` are not wired into
  any command yet, so `[attribution].agents`, `sources` and `match_tolerance_minutes` are
  not read from config. Phase 6 (`status`, `doctor`) does this.
- **ChatGPT desktop app (Work mode) threads.** They are stored in its SQLite files, not
  rollouts. **Proposed owner: Phase 5**, with the other SQLite-based tools (sql.js).
- **Logs from sessions in an unrelated folder.** A session started in another folder can
  edit the repository by absolute path, as our own Claude capture did. `locate()` only
  looks at sessions whose cwd is the repository, a parent or a subfolder, so such logs are
  missed. Scanning every log for paths into the repository is possible but slower; decide
  in Phase 6 with the performance budgets.
- **Notebook edits** (`.ipynb`), and WSL paths (`/mnt/e/...`).
- **Not yet covered by fixtures:** several sessions editing the same file in turn, and
  renames across commits.

### Risks and things to watch

- **Shell edits are invisible.** Edits made through shell commands (a heredoc, `sed`,
  PowerShell) are not tool edits, so they are not in the logs. Codex sometimes writes files
  that way. Those lines rely on trailers.
- **Codex trailer is opt-in.** Codex adds its trailer only when `commit_attribution` is on.
  Its session logs are the main evidence.
- **Formats change often.** Formats changed twice in the Codex versions we saw (the
  `FileChange` items, and zstd archives). The fixtures pin today's shapes; recapture when
  a tool updates.
- **Fallback fingerprints can over-match.** The pair and single-line fingerprints raise
  recall. A human line identical to an agent line at a hunk edge, in the same file, could
  match. No such case was seen in the fixtures; watch for it in dogfooding (Phase 16).
- **Node 22.15 or later** is needed to read `.jsonl.zst` rollouts. Older Node versions skip
  them with a warning.
- **One-off files outside the repo:** `E:\naur\codex-capture` (the Codex scratch repository)
  can be deleted. The Codex desktop app also created
  `Documents\Codex\2026-11-30\i-want-to-do-this-assignment` during the first capture
  attempt.

## Phase 3: Git layer, trailers and manual marks (30 November 2026)

### Built

- **Git layer** (`@naur/attribution`, `src/git/`). Runs the git binary through execa, behind an
  injectable `GitRunner`. Every command is local and read-only.
  - `GIT_OPTIONAL_LOCKS=0`, so `git status` never refreshes the index.
  - `LC_ALL=C`, plus `-c core.quotepath=off -c log.showSignature=false -c color.ui=false`
    on every command, so the user's git config cannot change the output naur parses.
  - Commands: `ls-files`, `ls-tree`, `status --porcelain -z`, `hash-object --stdin-paths`,
    `blame --line-porcelain -M`, `log --no-walk --stdin`, first commit SHA and origin URL.
  - `openRepository(path)` roots the runner at the top level, because git prints status
    paths relative to it.
  - Named errors: `NotAGitRepositoryError` (exit code 4), `BlameIgnoreRevsError` (exit
    code 2), `GitNotFoundError` and `GitCommandError`.
- **Trailer and bot-author patterns** live in `packages/attribution/data/agents.json`.
  - The file is validated with zod and carries `schemaVersion`.
  - Every pattern has a `source` field, because JSON has no comments.
  - Bot authors are checked before trailers. Matching is case-insensitive, and `^` matches
    at the start of any line of the message.
  - **Deviation from the spec's initial set:** the trailer patterns need the tool's name as
    a whole word in the name part, before `<`. So `Jane <jane.cursor@example.com>` is not
    Cursor, and `Claude Shannon <claude@example.com>` is not Claude Code. Bot e-mails are
    anchored, so `123+mycopilot@users.noreply.github.com` is not the Copilot bot.
    Indented trailers are accepted.
- **Manual marks** in `.naur/marks.toml`. A mark covers a file, a folder (path ending in `/`)
  or a line range. The most specific mark wins: a line range, then a whole file, then the
  deepest folder.
  - `addMark` and `removeMark` split overlapping ranges.
  - The file is written sorted and atomically, so the same marks always give the same bytes.
- **`naur mark <paths…> --agent [id] | --human`** and **`naur unmark <paths…>`**. Paths
  accept `file:12` or `file:10-24`, and are resolved from the working folder or `--repo`.
  Windows drive colons are left alone. The commands write only `.naur/marks.toml`.
- **Line labels** in priority order (spec section 6.1): manual (high), then trailer or bot
  author (medium), then default (human, low). Session logs are a hook for Phase 4.
  - Uncommitted and untracked lines get the default label.
  - A line a human changed after an agent commit blames to the human commit, so it is
    labelled human (step 7).
- **Region attribution.** Agent share counts non-blank lines. The state uses the 0.7 and
  0.1 thresholds. Confidence is the lowest among the agent lines, and the agent list is sorted.
- **Cache** in `.naur/cache/attribution.json`, validated with zod and carrying `schemaVersion`.
  - Git-based labels are stored per file as runs, keyed by blob SHA: the HEAD blob for clean
    files, the working-tree blob for changed ones.
  - Each entry also records whether the file was dirty. A dirty entry is never reused once
    the file is clean, because committing the same content can add a trailer.
  - The cache records the HEAD it was built at. When HEAD moves, the files touched by any
    commit in the symmetric difference are blamed again. This covers new commits, amends
    and rebases. If the old HEAD is gone, every file is blamed again.
  - A fingerprint (schema, patterns hash, enabled sources) throws away the whole cache when
    any of them changes.
  - Marks are applied after the cache is read, so editing marks never re-blames.
  - Entries for deleted files are pruned. A corrupt cache is rebuilt, never trusted.
- **Working-tree states:**
  - A staged rename is blamed against the old path's history (`blame --contents`).
  - A file removed with `git rm --cached` but kept on disk counts as untracked.
  - Submodules and untracked nested repositories are skipped instead of failing.
  - SHA-256 repositories are parsed.
- **Core additions** (pure: no file or environment access):
  - `config.toml` schema with the section 12.2 defaults. Unknown keys are errors, and a
    newer `schema_version` gets a clear message. `loadConfig` reads the file; it lives in
    the CLI.
  - `AGENT_IDS` and `AgentIdSchema`.
  - `repoId` = sha1(first commit + normalised remote URL). SSH, HTTPS and git:// URLs
    normalise to the same value.
  - `dataDir` and `repoDataDir`: XDG on Linux, Application Support on macOS, LOCALAPPDATA on
    Windows. The platform info is passed in (`currentPlatform()` in the CLI).
- **Fixture repository builder** (`fixtures/repos/make-repos.ts`). It keeps its own model of
  which commit last wrote each line, so the ground truth does not come from the code under
  test.
  - It builds repositories in the OS temp dir with fixed dates, identity and config.
  - Cases: 16 trailer and bot-author commits, human edits of agent code, moved lines, a CRLF
    file, uncommitted and untracked changes, and range, file and folder marks.
- The packed-CLI e2e test now packs the `@naur/*` packages the CLI depends on and installs
  them together. They are not on npm before 1.0.

### Acceptance criteria

| Criterion | Status |
|---|---|
| On the fixture repos, line labels match the ground truth for 100% of trailer and manual cases | **Passed:** `tests/attribution-fixtures.test.ts` checks every line of every fixture file. That is more than 140 lines and 14 distinct source/agent cases, with zero mismatches. |
| A second run on an unchanged repo reads only the cache (verified with a spy) | **Passed:** a spy `GitRunner` shows the second run makes no `blame` or `log` calls, only listing calls (`ls-files`, `rev-parse`, `ls-tree`, `status`, `hash-object`). Results are identical and the cache is not rewritten. Editing one file re-blames exactly that file. |

### Facts verified (Appendix C: trailer and bot-author formats, 29–30 November 2026)

| Agent | Format | Source |
|---|---|---|
| Claude Code | `Co-Authored-By: Claude <model> <noreply@anthropic.com>`, `🤖 Generated with [Claude Code](https://claude.com/claude-code)` | Claude Code's own attribution text |
| Codex | `Co-authored-by: Codex <noreply@openai.com>` (only when `commit_attribution` is on) | github.com/InvictusNavarchus/llm-coauthors; codex.danielvaughan.com (2026-03-28) |
| Cursor | trailer and cloud-agent author `Cursor Agent <cursoragent@cursor.com>` | cursor.com/docs/integrations/git; Cursor forum |
| Copilot | coding agent author `copilot-swe-agent[bot] <198982749+Copilot@users.noreply.github.com>`; VS Code trailer `GitHub Copilot <copilot@github.com>` | github.blog changelog 2026-03-20; heise.de |
| Devin, Jules | bot authors `devin-ai-integration[bot]`, `google-labs-jules[bot]` | spec section 6.4 (unchanged) |
| Gemini CLI, OpenCode | no default trailer found; no patterns added | gemini-cli discussion #11447 |

### Review (subagent) and fixes

The review found 20 issues. All are fixed or documented, and each fix has a test
(`tests/attribution-history.test.ts`, plus the unit and CLI tests).

| # | Finding | Fix |
|---|---|---|
| 1 | **Critical:** a cache entry built while a file was dirty was reused after the same content was committed with a trailer, so the trailer was lost | Entries record `dirty`; a dirty entry is never reused for a clean file |
| 2 | An amend or rebase that changes a trailer without changing content kept stale labels | The cache records HEAD; files touched in the symmetric difference are re-blamed |
| 3 | Untracked nested repositories and modified submodules crashed the run | Skipped (status entries ending in `/`, gitlinks, non-files) |
| 4 | A staged rename lost all attribution | Blamed with `--contents` against the old path |
| 5 | Wrong-case paths (Windows, macOS) and symlinked working folders gave marks that never apply | Paths are canonicalised with the native `realpath` |
| 6 | `log.showSignature` could corrupt log parsing; a missing `blame.ignoreRevsFile` broke blame | `-c` overrides; a missing ignore-revs file raises `BlameIgnoreRevsError`. The ignore-revs file itself is honoured (git 2.45 cannot clear it) |
| 7 | `git rm --cached` files disappeared from the results | They count as untracked |
| 8 | A runner rooted in a subfolder gave paths that never match | `openRepository` roots it at the top level |
| 9 | `unmark` gave no hint when a folder or file mark still covers the lines | Notes say which mark still applies; `mark` lists narrower marks that still win |
| 10 | Unmarking lines of a whole-file mark silently turns it into ranges | Kept as designed, and now explained in the output and `--help` |
| 11 | Unanchored bot e-mails and broad trailer patterns matched humans | Anchored and tightened (see the deviation above) |
| 12 | A missing `--repo` folder exited 1 | Exit code 2 with an actionable message |
| 13 | `loadConfig` did file I/O in core | Moved to the CLI; `dataDir` takes platform info as an argument |
| 14 | `toPosixPath` on git output could corrupt POSIX names containing `\` | Removed for git output; the CLI converts only the Windows separator |
| 15–16 | Tests did not cover history changes, pattern changes or negative trailer cases | Added |
| 17 | Tests read the developer's global git config | `vitest.config.ts` sets `GIT_CONFIG_NOSYSTEM` and an empty `GIT_CONFIG_GLOBAL` |
| 18 | No tests for wrong case, symlinked working folders, `exitCodeFor` or `processIo` | Added. The wrong-case test runs only on case-insensitive file systems |
| 19 | SHA-256 repositories gave no labels | Parsed |
| 20 | `naur mark` rewrites `marks.toml` and drops hand-written comments | Documented in `--help` |

### Deferred

- Session-log evidence (priority 2 and 3, steps 1–3 and 5 of section 6.3) and its
  `match_tolerance_minutes`: **Phase 4**. The label priority already has a place for it.
- `[attribution].agents` limits which agents' session logs are read (Phase 4/5). Trailers
  and bot authors always count. The spec does not say; this keeps Devin and Jules, which are
  not in the default list, attributed.
- `loadConfig` is not yet used by any command. Phase 6 (`status`, `doctor`) wires config,
  attribution and regions together.
- Unstaged renames (a plain `mv`) look like a deletion plus a new file until `git add`.

### Risks and things to watch

- The VS Code Copilot trailer is reportedly added even to commits a person wrote. Those
  lines get medium confidence, as the spec intends; `naur doctor` should explain this.
- Codex adds its trailer only when `commit_attribution` is on, and through prompt
  instructions rather than a hook. Expect missed Codex commits until session logs (Phase 4).
- Large repositories: the first run blames every file (one git call per file). Phase 6
  should measure this against the section 21.2 budgets and parallelise blame if needed.
- Tests need git 2.28 or later (`init --initial-branch`). CI runners have newer versions.
- File names containing `\` cannot be marked (marks reject backslashes, so that Windows
  paths written by hand are caught).

## Phase 2: Language layer: Rust, Go, Java, C# (29 November 2026)

### Built

- **Four language packages** with the same structure as Phase 1: checksum-verified
  grammar, region and call queries, region rules, test-file globs and test-runner detection.
  - `@naur/lang-rust`: tree-sitter-rust 0.24.0
  - `@naur/lang-go`: tree-sitter-go 0.25.0
  - `@naur/lang-java`: tree-sitter-java 0.23.5
  - `@naur/lang-csharp`: tree-sitter-c-sharp 0.24.0
- **Signature-based IDs for overloads** (core). A `RegionCandidate` can carry a
  `signature`, and its ID then uses `"signature:n"` as the ordinal, so reordering
  overloads never changes an ID.
  - Java and C#: parameter types, including `ref`/`out`/`params`, generic arity, and
    `static` for static constructors.
  - Rust: the impl's `Trait for Type`.
  - Languages without a signature keep their numeric ordinals, so TS/JS/Python IDs are
    unchanged from Phase 1 (tested).
- `RegionCandidate.prefix` adds qualified-name parts that are not enclosing nodes. It is
  used for Go receivers: `func (s *Server) Handle` becomes `Server.Handle`.
- `RegionExtractor.captures(file, source, query)` runs another query, such as
  `callQuery`, for the call graph in Phase 8. Every language's call query is tested.
- Golden fixtures: 24 files for each new language (168 in total across 7 languages). They
  cover overloads, nested functions, generics, test modules, annotations and attributes,
  anonymous classes, file-scoped namespaces, CRLF, and trap snippets.

### Region rules (approved before the build)

| Language | Regions | Not regions |
|---|---|---|
| Rust | `fn` items; in `impl` or trait default -> method, else function (no constructors: `fn new` is a method) | bodiless trait signatures, closures, `extern` declarations, test code (`#[test]`, `#[x::test]`, anything in `#[cfg(test)] mod`) |
| Go | `func` -> function; methods -> method, named by receiver base type | function literals |
| Java | methods with a body -> method; constructors and compact record constructors -> constructor (also enum, record, nested, anonymous-class and interface `default` methods) | bodiless methods, lambdas, initializer blocks |
| C# | methods (block or expression body) -> method; constructors -> constructor; local functions -> function; block and file-scoped namespaces qualify names | properties and accessors, operators, destructors, bodiless interface members |

Attributes and annotations belong to the span but not to the size, as in Phase 1.

### Acceptance criteria

| Criterion | Status |
|---|---|
| Same gates as Phase 1 for each language | **Passed:** 24 golden files per language, exact match (344 expected regions across the four languages). |
| Overloads in Java and C# get distinct stable IDs | **Passed:** `tests/languages.test.ts` reverses Java method and constructor overloads, C# `ref`/`out`/generic overloads and static vs instance constructors, and Rust trait impls. Every ID stays the same and all are distinct. |

### Test runners detected (naur builds the command)

| | Detected from | Command |
|---|---|---|
| Rust | `Cargo.toml` | `cargo test` |
| Go | `go.mod` | `go test -json ./...`; related: `./<pkg>/...` |
| Java | `pom.xml`, else `build.gradle(.kts)` / `settings.gradle(.kts)` | `mvn -q test` / `gradle test` |
| C# | `*.sln`, `*.slnx`, `*.csproj` in the root | `dotnet test --logger trx` |

### Review (subagent, after merge) and fixes

The review was cut short by a usage limit before PR #4 was merged (CI was green on all
13 checks), then rerun on `main`. Go had no findings. These were fixed on
`phase/02-review-fixes`, each with a test or golden fixture:

- **Java**:
  - C-style array parameters (`int a[]`) dropped their dimensions from the signature.
  - Generic overloads that differ only by bounds shared a signature; the signature now
    includes the type parameters and bounds.
  - A constructor and a method named like the class could collide; constructor
    signatures now start with `new`.
  - Methods in different enum constants (`PLUS { apply }`, `MINUS { apply }`) and in
    different anonymous classes shared a name. Enum constants and the variables holding
    anonymous classes are now scopes (`Op.PLUS.apply`, `A.r1.run`).
  - Compact constructors are scopes.
  - Comments between annotations are not counted in size.
- **C#**: explicit interface implementations (`void IFoo.Bar()`, `void IBar.Bar()`)
  shared a signature; the signature now includes the interface. Comments between
  attributes, and comments inside parameter lists, are ignored.
- **Rust**:
  - Impls for `&'a mut Foo`, tuples, arrays and `dyn Trait` gave names with spaces or
    lifetimes. The base type now comes from the syntax tree.
  - Test-only code is now excluded however the cfg is written: `#[cfg(all(test, …))]`,
    inner `#![cfg(test)]` in a module or file, and `#[cfg(test)]` on an impl.
    `cfg(any(test, …))` is still counted.
  - `**/tests.rs` (out-of-line test modules) is now a test glob.
- **Tests**: plain (non-overloaded) functions keep their IDs when moved, for every new
  language. Size checks cover Rust and C# attributes. 449 tests, 96.5% line coverage.

### Deferred

- Structured test output (surefire XML, TRX, `go test -json` parsing, pytest JUnit XML) is
  built in Phase 7 together with test runs.

### Risks and things to watch

- The C# grammar is 7.2 MB, the largest file in the published packages. It is loaded only
  when a repository has C# files.
- Gradle projects with a wrapper (`./gradlew`) are run with `gradle`. Revisit when test
  runs are built in Phase 7.

## Phase 1: Language layer: TS, JS, Python (29 November 2026)

### Built

- **Core types** (`packages/core/src/types.ts`): every interface from spec section 5.3,
  plus `DrillPrompt`, `Mutator` and `TestCommand`, which 5.3 uses but does not define.
  naur extensions to `LanguagePlugin`: `grammarFor(file)` (TypeScript uses the TSX
  grammar for `.tsx`) and `syntax` (the language's region rules).
- **Grammar loader** with pinned versions and checksums. `pnpm grammars:update` runs
  `scripts/update-grammars.ts`, which downloads the pinned npm grammar packages and copies
  only their `.wasm` files into `packages/lang-*/grammar/`, along with a `manifest.json`
  (zod-validated) holding SHA-256 checksums. Before anything is loaded, the bytes are
  checked against the manifest; a mismatch throws `GrammarChecksumError`. The grammar
  npm packages are never dependencies, because they contain native code.
- **Generic region extractor** in core (`RegionExtractor`, `extractRegionsFromTree`). It
  runs the plugin's `regionQuery` and asks the plugin's `syntax.classify` what each
  captured node is. It computes qualified names from enclosing scopes, and the stable ID
  `sha1(file NUL qualifiedName NUL ordinal)`, where the ordinal counts same-named regions
  in order. It also computes `contentHash` and `loc`, and skips regions under
  `min_region_loc` (3). Output is sorted, so it is deterministic.
- **@naur/lang-js**: the JavaScript/TypeScript region rules, the queries, vitest/jest
  detection and the test-file globs. **@naur/lang-ts**: the TypeScript and TSX grammars,
  reusing the lang-js rules. **@naur/lang-python**: the Python rules, the queries, and
  pytest detection from `pytest.ini`, `pyproject.toml` or `setup.cfg`.
- **Golden fixtures**: `fixtures/make-fixtures.ts` builds 24 files per language
  (`.ts .tsx .mts .cts`, `.js .mjs .cjs .jsx`, `.py`) from 50 snippets. Every expected
  region is marked in the code with a `@region` / `@end` comment, so expected lines are
  computed, not counted by hand. Trap snippets cover overloads, abstract methods,
  interfaces, callbacks, IIFEs, lambdas and one-liners. One file in four uses CRLF.
  `pnpm fixtures:update` rewrites them, and a test fails if the committed files are stale.
- A `source` export condition maps `@naur/*` to `src/index.ts` for type checking,
  vitest and `pnpm naur`; published packages still use `dist/`.

### Region rules (decided with the owner before the build)

| | Regions | Not regions |
|---|---|---|
| TS/JS | function and generator declarations; class and object-literal methods (`constructor` -> constructor); arrow/function expressions assigned to a variable, class field, object key, `x.y = …`, or `export default` | anonymous callbacks, IIFEs, overload signatures, abstract methods |
| Python | `def` / `async def`; inside a class -> method; `__init__` -> constructor | lambdas |

Nested functions are their own regions (`outer.inner`). Decorators belong to the span and
the content hash, but **not** to `loc` or the 3-line minimum, so a decorated one-liner is
not a region. Comments between decorators and a member are skipped. `satisfies`, `as`,
`<T>x`, `x!` and parentheses are unwrapped when naming objects and functions.
`export default { … }` objects are named `default`. Python stubs whose body is only `...`
(`@overload`, Protocol members) are not regions. Python functions under `if` / `try` /
`with` in a class body are methods.

Also not regions under these rules (by design, for the owner to know):
`obj['k'] = function () {…}`, `export = function () {…}`,
`cond ? function () {…} : null` and `a || function () {…}`.
`export const Foo = class Bar {…}` names its methods `Bar.run`.

### Acceptance criteria

| Criterion | Status |
|---|---|
| 100% of expected regions found and no false regions on all golden fixtures | **Passed:** `tests/golden-regions.test.ts`, 72 files (24 per language), exact match of kind, name, qualified name and lines. |
| Region IDs stay the same when a function is moved within its file | **Passed:** move tests in `lang-ts.test.ts` and `lang-python.test.ts` (ID and content hash unchanged; also unchanged when only indentation or line endings change). |
| Parsing a 50,000-line TypeScript repository takes under 5 s on CI | **Passed on CI** (PR #3: all 13 checks green, all 6 matrix jobs; 0.86 s locally on Windows, Node 26). It times parsing and extraction; loading the grammar (once per process) is not included. |

### Facts verified

- The grammar versions pinned on 29 Nov 2026 (see Phase 0) load in web-tree-sitter
  0.27.2. Their npm integrity hashes are in each `grammar/manifest.json`.
- Parse-tree shapes were checked before writing the rules. In TypeScript, decorators are
  siblings of the method in `class_body`, not children. Python wraps decorated functions
  in `decorated_definition`.

### Review (subagent) and fixes

The review found no acceptance or rule failures, and these edge cases, all fixed with tests
or new golden fixtures:
- A lone CR shifted line maths, because tree-sitter counts only LF. `splitLines` now
  splits on LF only and drops the CR of CRLF. A leading BOM is ignored.
- Python `@overload` stubs were regions, which made the real function's ID depend on
  how many stubs came before it.
- Decorators counted towards the 3-line minimum.
- `export default { … }` objects, class expressions used as object values or fields, and
  `<T>x` type assertions were not named or unwrapped.
- Python methods under `if` / `try` in a class body were classified as functions.
- Plain `Error`s were replaced by `GrammarNotLoadedError` and `ParseFailedError`.
- `pnpm grammars:update` now checks every pinned file before replacing the grammar folder.

### Deferred

- `literalAssertQueries` (Phase 8) and `mutators` (Phase 7) are empty lists.
- zod schemas for the section 5.3 types (Region, Review, cards…) are added with the
  stores that read them from disk: attribution cache (Phase 3) and card store (Phase 6).
  No section 5.3 type is read from disk yet. The one file read in Phase 1, the grammar
  manifest, is zod-validated.
- pytest `--junitxml` and the other structured-output flags are added in Phase 7, when
  test results are parsed. `TestCommand` gets the report path then.
- Excluding generated and vendored files (section 7.1) belongs to scanning, which is
  built in Phase 3 (file listing) and Phase 6 (`naur status`).
- "Changed code" handling (partial forgetting when `contentHash` changes, section 7.1)
  needs cards, so it is built in Phase 9. `contentHash` is ready for it.

### Risks and things to watch

- Same-named functions inside different *anonymous* callbacks (for example two
  `function helper` inside two `describe` blocks) share a qualified name. Their IDs then
  depend on order and swap when the callbacks are reordered.
- `npmIntegrity` in grammar manifests is recorded when the grammars are downloaded, not
  compared with an earlier value. The committed `.wasm` SHA-256 is the real pin.
- A region keeps its ID when it moves within a file, but not when it moves to another
  file or is renamed. That is the spec's definition.
- Overloaded Java/C# methods (Phase 2) need signature-based ordinals, not order-based
  ones; see the analysis document, finding A6.
- Biome must never format `fixtures/regions/` (excluded in `biome.json`), and git must
  not normalise its line endings (`-text` in `.gitattributes`).

## Phase 0: Repository, tooling and CI (29 November 2026)

### Built

- pnpm workspace with every package from spec section 19 as an empty shell:
  `@naur/core`, `@naur/attribution`, `@naur/lang-{ts,js,python,rust,go,java,csharp}`,
  `@naur/drills`, `@naur/ai`, `@naur/report`, the CLI `naur`, and the private
  `integrations/{claude-code-plugin,github-action,vscode}`.
- Strict TypeScript with project references (`tsc -b`), ES modules, `NodeNext`.
  Source imports use `.ts` extensions, so `pnpm naur <args>` runs the CLI straight
  from source with Node's type stripping (Node 22.18+).
- Builds with tsdown (ESM, `.mjs` + `.d.mts`, Node 22 target).
- CLI skeleton: `naur --version`, `--help`, the global flags from section 14
  (`--repo`, `--json`, `--no-color`, `--verbose`, `--quiet`) and the exit codes
  from section 14. Usage errors exit with 2 (invalid configuration).
- Lint and format with Biome (no default exports, no `any`, `node:` imports).
- Tests (vitest):
  - one test per package
  - CLI program tests (version, help, global flags, exit codes)
  - `tests/workspace.test.ts`: section 19 layout, single shared version, MIT +
    ESM + Node 22 manifests, strict tsconfig, no default exports or `any`, and
    no native module anywhere in each package's runtime dependency tree
    (CLAUDE.md rule 7; `@resvg/resvg-js` is the one allowed exception)
  - `packages/cli/src/bin/naur.test.ts`: runs the real bin from source in a
    child process (version, exit code 2 on an unknown option or command)
  - `packages/cli/e2e/pack.test.ts`: `pnpm pack`, install the tarball in a temp
    folder, run the installed `naur` bin shim with `--version`
- CI (`.github/workflows/ci.yml`): ubuntu, macOS and Windows x Node 22 and 24;
  lint, typecheck, test, `pnpm naur --version` from source, build, the
  pack-and-install test, and `npx ./naur-<version>.tgz --version` from a clean
  folder, checking the printed version. A final `ci-required` job is the one check
  the branch ruleset requires.
- `pnpm -w test:coverage` (vitest + v8) with a 70% line floor. The per-package
  85% targets from section 21.3 are enforced once each package has real code.
- Every published package ships the MIT LICENSE and a README.
- CodeQL (weekly and on pull requests; runs only once the repo is public), Dependabot (npm and Actions, weekly),
  Changesets with all packages versioned together.
- MIT LICENSE, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, issue and PR templates,
  README stub, `.gitattributes` forcing LF.

### Acceptance criteria

| Criterion | Status |
|---|---|
| `pnpm -w build && npm pack` in packages/cli, then `npx ./naur-*.tgz --version` prints the version on all CI runners | **Passed.** CI run #2 on PR #1: the version check passed on all 6 jobs. |
| CI is green on all 6 matrix jobs | **Passed.** PR #1, CI run #2: ubuntu, macOS and Windows x Node 22 and 24, plus `ci-required`; 126 unit tests and the e2e test on every job. Merged to `main` as 7cb3d4b. |

### Decisions and deviations from the spec

- **tsdown instead of tsup** (section 18). tsup 9.0.0's README says it is no longer
  actively maintained and points to tsdown. Spec section 18 updated.
- **Biome instead of ESLint + Prettier.** The spec allows either.
- **CI minutes.** The repo is private on the free plan (2,000 minutes a month;
  macOS counts 10x, Windows 2x). Pushes to `phase/**` branches run Linux only, and
  report their final check as `ci-linux-only`, so they can never satisfy the
  required `ci-required` check. Pull requests to `main`, pushes to `main` and manual
  runs use the full 6-job matrix. Pushes to other branch names (for example
  `dependabot/**`) get CI only through their pull request. This differs from section
  23's "every push".
- **CodeQL** is skipped while the repo is private, because code scanning on private
  repos needs paid GitHub Code Security. It starts when the repo goes public.
- **Markdown is not formatted by Biome**, because it rewrote CLAUDE.md's aligned
  columns.
- **tsdown asks for permission to install agent "skills"** into the project.
  Denied in `pnpm-workspace.yaml`.

### Versions pinned (verified 29 November 2026 on the npm registry)

| Tool | Version | Note |
|---|---|---|
| Node.js | 22 and 24 in CI; `engines >=22` | 24 and 26 are LTS; 22 is in maintenance |
| pnpm | 12.23.0 | via `packageManager`; corepack no longer ships with Node 25+ |
| TypeScript | 7.0.2 | released 29 Nov 2026 (native compiler); `tsc -b` works |
| tsdown | 0.23.7 | peer range includes TypeScript 7 |
| vitest | 5.1.2 | |
| @biomejs/biome | 2.6.9 | |
| @changesets/cli | 3.1.0 | |
| commander | 15.1.0 | CLI only |
| @types/node | 22.20.7 | matches the oldest supported Node |
| actions/checkout | v7 | |
| actions/setup-node | v7 | |
| pnpm/action-setup | v6 | |
| github/codeql-action | v4 | |

### Facts verified (Appendix C)

- npm name `naur` is free (registry returned 404 on 29 Nov 2026).
- npm provenance: `publishConfig.provenance: true` is set on public packages.
  Trusted publishing from GitHub Actions is configured in the release workflow, which is
  not built yet. See Deferred.
- Prebuilt WASM grammars (Phases 0, 1 and 2): every grammar package ships a
  prebuilt `.wasm`, and each one loads and parses a sample function in
  web-tree-sitter 0.27.2 (checked 29 Nov 2026):

  | Language | npm package | WASM file | ABI |
  |---|---|---|---|
  | TypeScript | tree-sitter-typescript@0.23.2 | tree-sitter-typescript.wasm (and -tsx) | 14 |
  | JavaScript | tree-sitter-javascript@0.25.0 | tree-sitter-javascript.wasm | 15 |
  | Python | tree-sitter-python@0.25.0 | tree-sitter-python.wasm | 15 |
  | Rust | tree-sitter-rust@0.24.0 | tree-sitter-rust.wasm | 14 |
  | Go | tree-sitter-go@0.25.0 | tree-sitter-go.wasm | 15 |
  | Java | tree-sitter-java@0.23.5 | tree-sitter-java.wasm | 14 |
  | C# | tree-sitter-c-sharp@0.24.0 | tree-sitter-c_sharp.wasm | 15 |

  These npm packages also contain native Node bindings (node-gyp), so naur must not
  depend on them. Copy each `.wasm` into `packages/lang-*/grammar/` with a pinned
  checksum, as section 7 says. The no-native-dependency test would fail otherwise.

### Names to reserve (section 23, owner actions)

- [x] GitHub organisation `naur-dev` and repository `naur-dev/naur`
- [x] npm: `naur` is refused by npm (too similar to nan and nano); the CLI is `naur-cli`
      instead, placeholder 0.0.1 published on 4 Dec 2026 (see the rename note at the top)
- [x] npm organisation `naur` (reserves the `@naur/*` scope), created 4 Dec 2026
- [ ] GitHub repository `naur-dev/naur-action` (created at launch per SETUP.md; reserve
      the name now if you want it guaranteed)
- [ ] VS Code Marketplace publisher `naur-dev` and Open VSX namespace `naur-dev`

### Deferred

- Release workflow (Changesets version PR, npm publish with provenance, vsce/ovsx,
  docs deploy). Section 23 lists it, but nothing can be published before 1.0.0
  (all packages release together at launch). **Proposed owner: Phase 16**, which
  does not list it yet. The owner needs to confirm this.
- VitePress docs site. Phase 16.

### Risks and things to watch

- When the CLI starts depending on `@naur/*` packages, `npm pack` would ship
  `workspace:*` versions. CI and the e2e test already use `pnpm pack`, which rewrites
  them. Keep it that way.
- Dependabot support for the pnpm 12 lockfile is unproven. Watch its first run.
- The branch ruleset requires `ci-required`. Do not rename that job.

- TypeScript 7.0 came out the same day as Phase 0. If tooling (tsdown dts,
  vitest, the VS Code extension test runner) misbehaves, pin TypeScript 6.x and
  note it here.
- pnpm 12 could not switch versions automatically on the maintainer's machine. Use
  `npx pnpm@12.23.0 …`, or `npm i -g pnpm@12.23.0`.
- The local git `user.name` is "Chamudi". GitHub attributes commits by e-mail, so
  they show as the maintainer's account.
