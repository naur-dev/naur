**naur**

Code coverage for human understanding

**v1.0 Implementation Guide for Claude Code**

Complete specification, build phases, research plan and launch plan

Author: Lakindu Nawanearachchi

Document version 1.0 · 29 November 2026

Status: ready to build

License of the software: MIT · GitHub organisation: naur-dev · npm package: naur-cli (command: naur)

**Contents**

- [1. How to use this guide](#1-how-to-use-this-guide)
- [2. Vision and principles](#2-vision-and-principles)
- [3. v1.0 scope: everything in one release](#3-v10-scope-everything-in-one-release)
- [4. Concepts and glossary](#4-concepts-and-glossary)
- [5. Architecture](#5-architecture)
- [6. Attribution engine](#6-attribution-engine)
- [7. Regions and language support](#7-regions-and-language-support)
- [8. Risk model](#8-risk-model)
- [9. Understanding coverage](#9-understanding-coverage)
- [10. Drills](#10-drills)
- [11. Scheduling and sessions](#11-scheduling-and-sessions)
- [12. Configuration and storage](#12-configuration-and-storage)
- [13. Privacy and security rules](#13-privacy-and-security-rules)
- [14. CLI reference](#14-cli-reference)
- [15. Outputs](#15-outputs)
- [16. Integrations](#16-integrations)
- [17. Optional AI layer](#17-optional-ai-layer)
- [18. Technology stack](#18-technology-stack)
- [19. Repository structure](#19-repository-structure)
- [20. CLAUDE.md (copy into the repository root)](#20-claudemd-copy-into-the-repository-root)
- [21. Testing strategy](#21-testing-strategy)
- [22. Build phases with Claude Code prompts](#22-build-phases-with-claude-code-prompts)
- [23. CI/CD and release](#23-cicd-and-release)
- [24. Research plan](#24-research-plan)
- [25. Paper outline](#25-paper-outline)
- [26. Launch plan](#26-launch-plan)
- [27. Timeline](#27-timeline)
- [28. Risks and mitigations](#28-risks-and-mitigations)
- [29. Success measures](#29-success-measures)
- [Appendix A. Prompt templates](#appendix-a-prompt-templates)
- [Appendix B. Definition of done (every phase)](#appendix-b-definition-of-done-every-phase)
- [Appendix C. Facts to verify during the build](#appendix-c-facts-to-verify-during-the-build)
- [Appendix D. Quick command reference](#appendix-d-quick-command-reference)

# 1. How to use this guide

This document is the single source of truth for building **naur v1.0**. It is written for two readers: you, and Claude Code. Every section is specific enough that Claude Code can implement it without guessing, and every build phase ends with checks that tell you whether the phase is really finished.

## 1.1 Put this guide inside the repository

Claude Code reads Markdown far better than Word files. After you create the repository, convert this guide and commit it:

```bash
pandoc naur-v1-implementation-guide.docx -t gfm -o docs/IMPLEMENTATION.md
git add docs/IMPLEMENTATION.md && git commit -m "docs: add implementation guide"
```

CLAUDE.md (section 20) tells Claude Code to treat docs/IMPLEMENTATION.md as the specification. If you change a design decision later, change it in that file first, then build.

## 1.2 The working rhythm with Claude Code

1.  **One phase per session.** Start each phase with /clear so old context does not leak in.

2.  **Point it at the spec.** Paste the phase prompt from section 22. Each prompt names the exact sections to read.

3.  **Plan first.** Switch to plan mode (Shift+Tab), read the plan, and approve it only when it matches the acceptance criteria.

4.  **Tests first.** Claude Code writes failing tests for the acceptance criteria, then the code that makes them pass.

5.  **Run every check.** pnpm -w lint && pnpm -w typecheck && pnpm -w test must be green before the phase is done.

6.  **Independent review.** Ask a review subagent (prompt in Appendix A) to check the diff against this guide. Fix what it finds.

7.  **Log progress.** Claude Code appends a short entry to PROGRESS.md: what was built, what was deferred, what to watch.

8.  **Commit.** One conventional commit per phase, for example feat(phase-7): mutation engine and spot-the-bug drill.

9.  **Never move on with red tests or skipped acceptance criteria.** If something cannot be done, record it in PROGRESS.md and decide with Claude Code before continuing.

## 1.3 How this guide is organised

| **Part** | **Sections** | **What it covers** |
|----|----|----|
| A. Product | 2–4 | Vision, full v1.0 scope, glossary |
| B. Design | 5–17 | Architecture, algorithms, data formats, CLI, outputs, integrations, AI layer |
| C. Build | 18–23 | Stack, repository layout, CLAUDE.md, testing, the 17 build phases with prompts, release |
| D. Research | 24–25 | Studies, ethics, analysis, paper outline |
| E. Launch | 26–29 | Launch plan, timeline, risks, success measures |
| Appendices | A–D | Prompt templates, definition of done, facts to verify, glossary of commands |

> **Words used in this guide.** "Must" means required for v1.0. "Should" means strongly recommended; skip only with a note in PROGRESS.md. "May" means optional.

# 2. Vision and principles

## 2.1 One line

> **naur is code coverage for human understanding.** Your agent writes the code. naur measures how much of it you can still explain, and helps you catch up in 5 minutes a day.

The name honours Peter Naur’s 1985 essay "Programming as Theory Building", which argues that a program is the theory in its developers’ heads, not the source code. When agents write the code, that theory can quietly disappear. naur makes the gap visible and gives you a way to close it.

## 2.2 The problem

- Coding agents now write a large share of committed code, and developers increasingly ship code they have not read closely.

- Controlled studies show that heavy delegation to AI lowers conceptual understanding, code reading and debugging skill.

- Teams talk about "comprehension debt" or "cognitive debt", but there is no standard, repeatable way to measure it.

- Existing tools check one pull request at a time. None gives a repo-wide number that changes over time like test coverage does.

## 2.3 Product principles

| **Principle** | **What it means in practice** |
|----|----|
| Local-first | No account, no telemetry, no server. Code and answers never leave the machine unless the user explicitly opts in to the AI layer. |
| Objective scoring | Spot-the-bug, call-path and predict-the-output drills are scored by facts (the planted bug’s line, the call graph, the real test value). AI never decides whether an objective drill was answered correctly. |
| Five minutes a day | Default session is 5 minutes. naur never blocks a commit, a push or a merge. |
| Honest numbers | Every score shows the confidence of the attribution behind it. Low-confidence data is labelled, not hidden. |
| Private by default | Personal learning data lives outside the repository. Team views use aggregates only, and only when every member opts in. |
| Works everywhere | One npx naur-cli command on macOS, Linux and Windows. No native build step, no Docker. |

## 2.4 Who it is for

- **Developers using coding agents** who want to stay in control of their own codebase.

- **Students and juniors** who want to learn from agent-written code instead of only shipping it.

- **Educators and bootcamps** who want an objective measure of understanding.

- **Maintainers** who want contributors to understand the code they change.

- **Researchers** studying comprehension debt, who need a reproducible instrument.

# 3. v1.0 scope: everything in one release

v1.0 ships every feature below. Nothing is deferred to a later version.

> **Trade-off you chose:** shipping everything at once moves the public launch from about week 7 to about week 15 (section 27). To protect momentum, run a private pilot with 10 students in week 6 on a development build.

## 3.1 Feature list

| **Area** | **v1.0 features** |
|----|----|
| Languages (7) | TypeScript, JavaScript, Python, Rust, Go, Java, C# |
| Attribution sources | Git co-author trailers and bot authors; session logs from Claude Code, Codex CLI, Cursor (CLI and desktop), Gemini CLI, OpenCode, GitHub Copilot CLI; manual marking |
| Analysis | Region extraction, agent share per line and region, risk weighting, understanding coverage, human baseline, per-file and per-directory breakdown, history over time |
| Drills (4 types) | Spot the bug (mutation-based), call path (call graph), predict the output (from real tests), explain it (optional AI, weaker evidence) |
| Scheduling | FSRS spaced repetition, risk-aware session builder, streaks, daily goal |
| Outputs | status, interactive drill terminal UI, HTML report, shields.io badge, shareable SVG/PNG card, team view (opt-in aggregates) |
| Integrations | Claude Code plugin (hooks, /naur command, anti-cheat skill); AGENTS.md snippet for other agents; GitHub Action (badge and contributor mode); VS Code extension |
| AI layer (optional) | Anthropic, OpenAI, Ollama and any OpenAI-compatible endpoint; bring your own key; off by default |
| Research kit | Anonymised export, timed debugging tasks, study protocol templates, analysis notebooks |

## 3.2 Explicit non-goals

- No blocking of commits, pushes or merges, anywhere.

- No hosted service, accounts, or cloud storage.

- No ranking or surveillance of individuals for managers. Team views show directories, never people.

- No claim to detect AI-written code that left no trace. naur reports what it can attribute and how confident it is.

# 4. Concepts and glossary

| **Term** | **Definition** |
|----|----|
| Region | One function, method or constructor, found by tree-sitter. The unit of measurement. |
| Agent share | Fraction (0–1) of a region’s non-blank lines written by an agent. |
| Region state | agent (share ≥ 0.7), human (share ≤ 0.1) or mixed (in between). |
| Attribution confidence | high, medium or low, depending on which evidence produced the label (section 6). |
| Risk weight (w) | How much a region matters: size, recent churn, how many callers it has, and how well it is tested (section 8). |
| Card | A region in the user’s personal learning deck, with FSRS memory state. |
| Retrievability R(t) | FSRS estimate (0–1) that the user can still recall how a region works at time t. Falls over time. |
| Understanding coverage | Risk-weighted average retrievability over agent-written regions. The headline number. |
| Human baseline | The same measure over human-written regions, for comparison. |
| Mutant | A copy of a region with one small, deliberate behaviour change (a planted bug). |
| Killed mutant | A mutant that makes at least one existing test fail at runtime. Only killed mutants are used for verified drills. |
| Drill | One question about one region. Four types (section 10). |
| Review | The recorded outcome of one drill: correct or not, time taken, hint used, FSRS rating. |
| Session | A timed set of drills, 5 minutes by default. |

# 5. Architecture

## 5.1 Big picture

naur is a TypeScript monorepo. A pure core library does all analysis and scheduling. Thin front ends (CLI, VS Code extension, GitHub Action, Claude Code plugin) call into it. Language support and agent-log support are plugins with fixed interfaces, so new languages and agents can be added without touching core.

```text
                 +-----------------------------------------------+
  front ends     |  cli  |  vscode  |  github-action  |  cc-plugin |
                 +-----------------------------------------------+
                                     | calls
                 +-----------------------------------------------+
  core           | scan -> regions -> attribution -> risk ->      |
                 | coverage        drills -> sessions -> fsrs     |
                 +-----------------------------------------------+
                    | uses                          | uses
  plugins    lang-* (7 languages)          agent-* (7 log adapters + git)
                    |                               |
  outputs    report (html, badge, card, team)   ai (optional providers)
```

## 5.2 Data flow

### Measuring

1.  **Scan:** list tracked and modified source files with git ls-files plus the working-tree diff, minus ignore paths.

2.  **Regions:** parse each file with its language plugin and extract regions (section 7).

3.  **Attribution:** label every line agent, human or mixed, with confidence (section 6).

4.  **Risk:** compute a weight for every region (section 8).

5.  **Coverage:** combine weights with the user’s card retrievability (section 9).

### Learning

1.  **Prepare:** generate and verify mutants and other drills for high-risk regions, in the background, cached by content hash.

2.  **Session:** the session builder picks due and new cards within the time budget (section 11).

3.  **Drill:** the user answers; the answer is scored objectively.

4.  **Review:** the result becomes an FSRS rating, which updates the card.

5.  **Snapshot:** a coverage snapshot is appended to history.

## 5.3 Core types (TypeScript)

These interfaces are the contract between packages. Claude Code must implement them in packages/core/src/types.ts and validate every file read from disk with zod schemas derived from them.

```ts
export type LangId = 'ts' | 'js' | 'python' | 'rust' | 'go' | 'java' | 'csharp';
export type AgentId = 'claude-code' | 'codex' | 'cursor' | 'gemini-cli'
  | 'opencode' | 'copilot' | 'devin' | 'jules' | 'unknown-agent';
export type Confidence = 'high' | 'medium' | 'low';

export interface Region {
  id: string;            // stable: sha1(file + qualifiedName + ordinal)
  file: string;          // repo-relative, POSIX separators
  lang: LangId;
  kind: 'function' | 'method' | 'constructor';
  name: string;
  qualifiedName: string; // e.g. "UserService.create"
  startLine: number;     // 1-based, inclusive
  endLine: number;
  contentHash: string;   // sha1 of normalised body
  loc: number;           // non-blank lines
}

export interface LineLabel {
  line: number;
  author: 'agent' | 'human';
  agent?: AgentId;
  confidence: Confidence;
  source: 'session-log' | 'trailer' | 'bot-author' | 'manual' | 'default';
}

export interface RegionAttribution {
  regionId: string;
  agentShare: number;    // 0..1
  state: 'agent' | 'human' | 'mixed';
  confidence: Confidence;
  agents: AgentId[];
}

export interface RiskFactors { loc: number; churn90d: number; fanIn: number; testGap: number }

export interface WriteEvent {           // produced by every agent adapter
  agent: AgentId;
  sessionId: string;
  timestamp: string;                    // ISO 8601
  file: string;                         // absolute or repo-relative
  kind: 'write' | 'edit' | 'patch';
  addedLines: string[];                 // normalised lines the agent introduced
}

export interface Drill {
  id: string;
  type: 'spot-bug' | 'call-path' | 'predict-output' | 'explain';
  regionId: string;
  verified: boolean;                    // e.g. mutant killed by a test
  prompt: DrillPrompt;                  // what the UI shows
  // the answer key is held in memory only and never serialised to disk
}

export interface Review {
  regionId: string; drillType: Drill['type']; operator?: string;
  correct: boolean; usedHint: boolean; ms: number;
  rating: 1 | 2 | 3 | 4;                // Again, Hard, Good, Easy
  subjective: boolean; at: string;
}

export interface LanguagePlugin {
  id: LangId; extensions: string[]; grammarWasm: string;
  regionQuery: string; callQuery: string; literalAssertQueries: string[];
  mutators: Mutator[]; testFileGlobs: string[];
  detectTestCommand(root: string): Promise<TestCommand | null>;
}

export interface AgentAdapter {
  id: AgentId;
  locate(repoRoot: string): Promise<string[]>;   // log files for this repo
  parse(file: string): AsyncIterable<WriteEvent>;
}
```

# 6. Attribution engine

Attribution answers one question for every line: did an agent write it? It combines four kinds of evidence. Stronger evidence wins.

## 6.1 Evidence sources

| **Priority** | **Source** | **Confidence** | **Notes** |
|----|----|----|----|
| 1 | Manual marks (.naur/marks.toml) | high | Always wins. Committable, so a team can share corrections. |
| 2 | Agent session logs, matched to current lines | high | Most precise: shows exactly which lines the agent wrote. |
| 3 | Commit trailer or bot author, plus a log match | high | Both sources agree. |
| 4 | Commit trailer or bot author only | medium | The whole commit is attributed; a human may have edited before committing. |
| 5 | No evidence | low | Defaults to human. Shown as "unattributed" in doctor. |

## 6.2 Agent log locations

> **Verify before building each adapter.** Agent tools change their storage formats often. The paths below come from public documentation and existing open-source converters as of November 2026. Phase 5 requires capturing a real, anonymised sample log from each tool and committing it as a fixture **before** writing the parser.

| **Agent** | **Typical location (macOS/Linux; Windows uses %USERPROFILE%)** | **Format** |
|----|----|----|
| Claude Code | ~/.claude/projects/\<encoded-cwd\>/\<session-id\>.jsonl | JSONL; Write and Edit tool calls carry file path and text |
| Codex CLI | ~/.codex/sessions/YYYY/MM/DD/rollout-\*.jsonl | JSONL rollout; patches applied by the agent |
| Cursor CLI | ~/.cursor/chats/ | SQLite |
| Cursor desktop | \<Cursor user dir\>/globalStorage/state.vscdb | SQLite key-value store |
| Gemini CLI | ~/.gemini/ (project temp dirs, checkpoints) | JSON / Markdown transcripts |
| OpenCode | ~/.local/share/opencode/ | JSON session files or SQLite |
| Copilot CLI | ~/.copilot/ (session state) | JSON / YAML; verify |

SQLite files are read with sql.js (WebAssembly), never a native SQLite module, so installs never need a compiler. Adapters open logs read-only and never modify them.

## 6.3 Matching algorithm

1.  **Collect write events.** Each adapter turns its logs into WriteEvents for files inside the repository. For Edit events, addedLines are the lines in the new text that are not in the old text (line diff). For Write events, all lines. For patches, the + lines.

2.  **Normalise.** Trim trailing whitespace, convert line endings to LF, drop blank lines and lines shorter than 4 non-space characters (too generic to match, such as a lone closing brace).

3.  **Fingerprint.** fingerprint = sha1(previous line + current line + next line), normalised. The neighbour context stops common lines like return result; from matching everywhere.

4.  **Blame.** Run git blame --line-porcelain on each file (plus the working-tree diff for uncommitted lines) to get each current line’s commit, author and time.

5.  **Match.** A current line is agent-written if its fingerprint matches an agent event whose timestamp is no later than the line’s commit time plus 10 minutes (configurable), and the line has not changed since.

6.  **Trailers.** For commits whose message has an agent trailer or whose author is an agent bot, every line introduced by that commit is agent-written with medium confidence, unless a log match raises it to high.

7.  **Human edits.** If a line matched an agent event but its current text differs (a human changed it afterwards), label it human, and the region becomes mixed.

8.  **Manual marks override everything.**

## 6.4 Trailer and bot patterns

Patterns live in packages/attribution/data/agents.json so the community can add new tools by pull request. Matching is case-insensitive. Initial set (verify current values in Phase 3):

```json
{
  "trailers": [
    { "agent": "claude-code", "pattern": "^Co-Authored-By: Claude.*<noreply@anthropic\\.com>" },
    { "agent": "claude-code", "pattern": "Generated with \\[Claude Code\\]" },
    { "agent": "codex",       "pattern": "^Co-Authored-By: .*Codex" },
    { "agent": "copilot",     "pattern": "^Co-Authored-By: .*Copilot" },
    { "agent": "cursor",      "pattern": "^Co-Authored-By: .*Cursor" }
  ],
  "botAuthors": [
    { "agent": "copilot", "email": "copilot@github\\.com|github-copilot\\[bot\\]" },
    { "agent": "devin",   "email": "devin-ai-integration\\[bot\\]" },
    { "agent": "jules",   "email": "google-labs-jules\\[bot\\]" }
  ]
}
```

## 6.5 From lines to regions

- agentShare = agent-written non-blank lines ÷ all non-blank lines in the region.

- State: agent if share ≥ 0.7, human if share ≤ 0.1, otherwise mixed. Thresholds are configurable.

- Region confidence = the lowest confidence among its agent-labelled lines (conservative).

- Results are cached in .naur/cache/attribution.json, keyed by file blob SHA, so unchanged files are never re-processed.

# 7. Regions and language support

All parsing uses web-tree-sitter with prebuilt WebAssembly grammars, pinned by version and checksum. Each language is a package packages/lang-\<id\> implementing LanguagePlugin.

| **Language** | **Region nodes** | **Call nodes** | **Test files** | **Test command detection** |
|----|----|----|----|----|
| TypeScript / JavaScript | function_declaration, method_definition, arrow or function expression assigned to a variable | call_expression | \*.test.\*, \*.spec.\*, \_\_tests\_\_/ | vitest or jest from package.json; related tests via vitest related --run or jest --findRelatedTests |
| Python | function_definition (method if inside class_definition) | call | test\_\*.py, \*\_test.py, tests/ | pytest (pyproject, setup.cfg, pytest.ini); --junitxml |
| Rust | function_item (method if inside impl_item) | call_expression, method calls | \#\[cfg(test)\] modules, tests/ | cargo test |
| Go | function_declaration, method_declaration | call_expression | \*\_test.go | go test -json ./\<pkg\>/... |
| Java | method_declaration, constructor_declaration | method_invocation | src/test/java, \*Test.java | Maven (mvn -q test) or Gradle (gradle test); surefire XML |
| C# | method_declaration, constructor_declaration, local_function_statement | invocation_expression | \*Tests.cs, \*.Tests projects | dotnet test --logger trx |

## 7.1 Rules

- Regions smaller than 3 non-blank lines are ignored (configurable min_region_loc).

- Test files are excluded from coverage but used to compute test gaps and to verify drills.

- Generated and vendored code is excluded by default: node_modules, dist, build, target, vendor, \*.min.js, files with "@generated" or "DO NOT EDIT" headers.

- **Stable IDs:** id = sha1(file + qualifiedName + ordinal), where ordinal separates overloads. Moving a function inside the file keeps its ID.

- **Changed code:** when contentHash changes, compute line similarity s between old and new bodies. Keep the card but multiply its retrievability by s (partial forgetting). If s \< 0.3, reset the card.

- Every language must reach these test gates: at least 20 golden fixture files, 100% of expected regions found, no false regions.

# 8. Risk model

Not every function matters equally. A 200-line payment function that changes weekly and has no tests matters far more than a small helper. The risk weight expresses that.

```text
w = log2(1 + loc)
    * (1 + a * churn90d_norm)
    * (1 + b * fanIn_norm)
    * (1 + c * testGap)

defaults: a = 1.0, b = 0.5, c = 0.5   (configurable in .naur/config.toml)
```

| **Factor** | **How it is measured** | **Range** |
|----|----|----|
| loc | Non-blank lines in the region | ≥ 3 |
| churn90d_norm | Commits touching the region in the last 90 days, divided by the repo’s 95th percentile, capped at 1 | 0–1 |
| fanIn_norm | Distinct callers in the repo (call graph, section 10.3), log-scaled and divided by the repo maximum | 0–1 |
| testGap | 0 if a test calls the region directly; 0.5 if only its file has related tests; 1 if no test reaches it | 0, 0.5, 1 |

**Example:** a 40-line function (log2(41) ≈ 5.36), medium churn (0.5), many callers (0.8), no tests (1): w = 5.36 × 1.5 × 1.4 × 1.5 ≈ 16.9. A 5-line helper with no churn, one caller and direct tests: w ≈ 2.58 × 1 × 1.0 × 1 ≈ 2.6.

# 9. Understanding coverage

## 9.1 Formula

```text
Coverage(t) = SUM_r [ w_r * share_r * R_r(t) ]  /  SUM_r [ w_r * share_r ]

over regions r with state "agent" or "mixed"
  share_r = agent share of r
  R_r(t)  = FSRS retrievability of the user's card for r at time t (0 if no card)
```

- **It fades on its own.** R falls over time, so coverage drops if you stop practising, just as real memory does. This is the key idea for the paper.

- **Mixed regions count partially,** in proportion to how much of them an agent wrote.

- **Confidence is always shown** next to the number: "attribution confidence: high for 81% of agent lines".

## 9.2 Human baseline

The same formula over human regions gives the human baseline. For regions the current user wrote (git author email matches git config user.email), the card starts at the last authoring time with a stability of 30 days (configurable). Authoring is evidence of understanding, but it fades too. Other people’s human-written regions start with no card.

## 9.3 Breakdowns and history

- Coverage per file and per directory (same formula restricted to those regions).

- **Debt hotspots:** regions ranked by w × share × (1 − R). The top 5 appear in naur status.

- A snapshot (time, coverage, baseline, agent share, region counts) is appended to coverage.jsonl after every session and every status run, at most once per hour.

## 9.4 Team coverage (opt-in)

- Each member runs naur team share, which writes .naur/team/\<member-hash\>.json containing only per-region retrievability rounded to 0.1. No answers, no times, no names (the hash is salted per repo).

- **Team coverage** = risk-weighted share of agent-written regions where at least one member has R ≥ 0.7.

- **Two-person coverage** = the same with at least two members (a bus-factor measure).

- Views are shown per directory only. naur never shows a per-person ranking.

# 10. Drills

Four drill types. The first three are scored objectively; the fourth is subjective and counts as weaker evidence.

## 10.1 Spot the bug (core drill)

### Generation

1.  Pick a region from the session queue.

2.  List all applicable mutation operators (table below) on the region’s syntax tree, excluding logging calls, string contents, comments and assertion text.

3.  Pick one operator, preferring the difficulty that matches the card’s stability (new cards get easier operators).

4.  Apply it to produce a mutant: the region’s code with exactly one change.

### Verification (the mutant must really change behaviour)

1.  Create a temporary detached worktree: git worktree add --detach \<tmp\> HEAD. Copy any uncommitted changes of affected files into it. **Never modify the user’s working tree.**

2.  Write the mutant into the worktree copy.

3.  Run the related tests (or the full suite if related-test selection is not available) with a timeout (default 60 s). Use structured output where available: JUnit XML (vitest, jest-junit, pytest, surefire), go test -json, TRX for dotnet; parse text for cargo.

4.  **Killed** = at least one test fails at runtime. **Rejected** = the build or type check fails (too easy to spot), or the run times out. **Survived** = all tests pass.

5.  Keep killed mutants as verified drills, plus the names of the failing tests. Survivors may be used only as unverified drills when the region has no tests, and the UI must say so.

6.  Delete the worktree immediately (git worktree remove --force). The mutant is cached in memory and, for re-use, only as an operator ID and location in .naur/cache/mutants/, never as mutated source text.

### Presentation and scoring

- The UI shows the mutated region with syntax highlighting and no diff, and asks: **"One line in this function is wrong. Which one?"**

- The user moves a cursor to a line and presses Enter. **Correct** if the line is inside the mutant’s changed span.

- Optional follow-up (verified drills only): **"Which test would catch it?"** Four choices: one real failing test and three decoys, which are other tests from the same files that passed.

- Feedback shows the original line, the mutated line and the test that caught it, so every drill teaches something.

### Mutation operators

| **Class** | **Operator** | **Example** | **Languages** | **Difficulty** |
|----|----|----|----|----|
| Relational | Boundary | \< ↔ \<=, \> ↔ \>= | all | hard |
| Relational | Equality flip | == ↔ !=, Python is ↔ is not | all | medium |
| Logical | Connector swap | && ↔ \|\|, and ↔ or | all | medium |
| Logical | Negation removal | !x → x, not x → x | all | easy |
| Arithmetic | Operator swap | \+ ↔ -, \* ↔ / | all | medium |
| Arithmetic | Off by one | n → n + 1 in index or loop bounds | all | hard |
| Constant | Literal change | 0 ↔ 1, true ↔ false | all | easy |
| Return | Return value | return x → zero value (null, None, 0, empty) | all | easy |
| Call | Statement call removal | delete a non-logging call statement | all | medium |
| Call | Argument swap | f(a, b) → f(b, a) when both have the same type or are both literals | all | hard |
| Error handling | Check flip | Go err != nil → err == nil; Rust ? removed where it type-checks | go, rust | medium |
| Control flow | Condition forcing | if (cond) → if (true) or if (false) | all | easy |

## 10.2 Predict the output

1.  Using each language’s literalAssertQueries, find test assertions that call the region with literal arguments and compare to a literal, such as expect(slugify("A B")).toBe("a-b") or assert parse("1,2") == \[1, 2\].

2.  Show the call with its arguments and ask for the result. The correct answer is the literal in the assertion.

3.  **Decoys** come from reality: run the same test against killed mutants of the region and parse the "received" value from the failure message (vitest, jest and pytest print it). Fill any gap with type-aware near misses (off-by-one numbers, neighbouring strings).

4.  Scoring is exact match on the chosen option.

## 10.3 Call path

- **Call graph:** for each region, collect call nodes and resolve names to regions in the repository. Resolution is name-based within the same module first, then imported modules, then globally unique names. Calls that cannot be resolved uniquely are dropped.

- **Question:** "Which of these functions can call X directly?" (choose all that apply) or "What does X call first when Y is true?" for simple branches.

- Options: real callers and non-callers from the same directory. Only generated when at least 90% of the region’s calls resolved uniquely.

- Scoring: exact set match = correct; partial = Hard rating.

## 10.4 Explain it (optional, needs the AI layer)

- The user writes 2–5 sentences explaining what the region does and why.

- The AI grades the explanation 0–3 against a rubric generated from the code (purpose, inputs, outputs, edge cases).

- Stored with subjective: true. It can never produce an Easy rating, and it never replaces an objective drill for the same region within 7 days.

## 10.5 From answers to FSRS ratings

| **Outcome** | **Rating** |
|----|----|
| Wrong | 1 Again |
| Correct with hint, or slower than 2× the user’s median time for that drill type, or partial set answer | 2 Hard |
| Correct | 3 Good |
| Correct, no hint, faster than 0.5× median time (not allowed for explain drills) | 4 Easy |

## 10.6 Anti-cheating

- Mutated code is never written to the working tree, and never stored as text in any cache. An agent reading the repository cannot diff it.

- Answer keys live in process memory only.

- While a drill is open, naur writes a lock file ~/.local/share/naur/active-drill.lock. The Claude Code skill and the AGENTS.md snippet tell agents to refuse to help while it exists.

- Cheating only hurts the user’s own score, so naur does not try to be a security boundary. Contributor mode (section 16.4) states this clearly.

# 11. Scheduling and sessions

- FSRS via the ts-fsrs library with its default parameters and a desired retention of 0.9 (configurable). Verify the current API in Phase 9.

- **Queue:** due cards sorted by w × share × (1 − R), followed by new cards (agent regions with no card) up to new_per_day (default 5), highest risk first.

- **Time budget:** default 5 minutes. Estimated drill time starts at 60 s and adapts to the user’s median per drill type. The session ends when the budget is used.

- **Drill type choice:** spot-the-bug by default, with call-path and predict-output mixed in when available (target mix 60/20/20), and explain only when the AI layer is on and the user opts in.

- **Prepared drills:** naur prepare (and a background start at the beginning of drill) generates and verifies drills for the next 3 sessions, using half the CPU cores.

- **Streaks and goal:** a day counts when at least one session is completed. The end-of-session screen shows the coverage change, for example "+2.4% today, 6-day streak".

# 12. Configuration and storage

## 12.1 Where data lives

| **Location** | **Contents** | **Committed?** |
|----|----|----|
| .naur/config.toml | Settings for the repository | Yes |
| .naur/marks.toml | Manual attribution marks | Yes |
| .naur/badge.json | shields.io endpoint badge data | Yes (optional) |
| .naur/team/\*.json | Opt-in team aggregates | Yes, if the team uses team view |
| .naur/cache/ | Attribution, regions, call graph, mutant locations | No (git-ignored by init) |
| \<data-dir\>/naur/\<repo-id\>/ | cards.jsonl, reviews.jsonl, sessions.jsonl, coverage.jsonl, settings.json | Never: personal data |

\<data-dir\> follows OS conventions: ~/.local/share on Linux (XDG), ~/Library/Application Support on macOS, %LOCALAPPDATA% on Windows. repo-id = sha1(first commit SHA + normalised remote URL), so clones of the same repository share progress.

Every JSON and JSONL record carries schemaVersion. A migration runs automatically when the version increases, after writing a backup.

## 12.2 Example config.toml

```toml
schema_version = 1

[scan]
languages = ["ts", "js", "python", "rust", "go", "java", "csharp"]
ignore = ["dist/**", "build/**", "vendor/**", "**/*.min.js"]
min_region_loc = 3

[attribution]
sources = ["manual", "session-logs", "trailers", "bot-authors"]
agents = ["claude-code", "codex", "cursor", "gemini-cli", "opencode", "copilot"]
match_tolerance_minutes = 10
agent_threshold = 0.7
human_threshold = 0.1

[risk]
churn_weight = 1.0
fan_in_weight = 0.5
test_gap_weight = 0.5

[tests]
command = "auto"          # or e.g. "pnpm vitest run"
timeout_seconds = 60
related_only = true

[drills]
session_minutes = 5
new_per_day = 5
mix = { spot_bug = 0.6, call_path = 0.2, predict_output = 0.2 }
allow_unverified = true

[scheduler]
desired_retention = 0.9
author_prior_stability_days = 30

[ai]
enabled = false
provider = "anthropic"    # anthropic | openai | ollama | openai-compatible
model = ""
send_code = false         # must be true before any code leaves the machine
base_url = ""

[badge]
metric = "agent-share"    # agent-share | self | team | team-or-self (agent-share holds no personal data)
```

# 13. Privacy and security rules

These rules are requirements. Claude Code must add a test for each one where testable (Phase 16 security review checks them all).

1.  No network access at all unless the AI layer is enabled, or the user runs an explicit publishing command (naur check-pr --post, or the GitHub Action posting its comment and badge). A test runs every other command with networking stubbed to fail and asserts no request is made.

2.  With AI enabled, code is sent only when send_code = true, and the first time per repository the CLI asks for explicit confirmation.

3.  API keys come from environment variables only (ANTHROPIC_API_KEY, OPENAI_API_KEY, NAUR_AI_KEY), never from committed files. There is no OS keychain support in v1, because it would need a native module.

4.  Agent logs are opened read-only. naur never writes, moves or deletes them.

5.  The user’s working tree is never modified, except for files naur owns under .naur/, and .gitignore and AGENTS.md during init (each with confirmation). No other path may be written.

6.  Test commands run only from config or auto-detection, never from strings found in agent logs or repository content.

7.  Temporary worktrees are created under the OS temp directory and always removed, including after crashes (cleanup on next start).

8.  Personal data never goes into the repository. Team files contain only rounded retrievability values and a salted member hash.

9.  Research export is anonymised (section 24.6) and requires a consent ID.

10. Telemetry: none. There is no "phone home", update check or analytics.

# 14. CLI reference

Binary name: naur. Global flags: --repo \<path\>, --json (machine-readable output), --no-color, --verbose, --quiet.

| **Command** | **What it does** | **Key flags** |
|----|----|----|
| naur init | Detect languages, test command and agent logs; write .naur/config.toml; add cache to .gitignore | --yes, --agents-snippet |
| naur status | Coverage, baseline, agent share, confidence, top 5 hotspots | --min \<pct\> (exit 3 if below), --path \<dir\> |
| naur drill | Interactive session | --minutes \<n\>, --type \<t\>, --region \<id\> |
| naur prepare | Generate and verify drills in advance | --sessions \<n\>, --jobs \<n\> |
| naur report | Write the HTML report | --out \<file\>, --open |
| naur badge | Update .naur/badge.json | --metric \<m\> |
| naur card | Write the shareable card | --png, --theme light\|dark, --out |
| naur team share / naur team view | Write own aggregate file / show team coverage by directory | --path |
| naur mark / naur unmark | Manual attribution for files or line ranges | --agent \<id\>, --human |
| naur explain \<region\> | AI explanation or hint (AI layer only) |  |
| naur doctor | Show attribution sources found, confidence, test command health, problems | --fix |
| naur check-pr \<number\> | Contributor mode: drill on regions a pull request touches, then post the result | --post |
| naur export | Anonymised research export | --research --consent-id \<id\> |
| naur research task | Timed debugging task for studies (section 24) | --task \<id\> |
| naur config get\|set | Read or change settings |  |
| naur completion \<shell\> | Shell completion script |  |

**Exit codes:** 0 success; 1 unexpected error; 2 invalid configuration; 3 coverage below --min; 4 not a git repository; 5 nothing to measure.

# 15. Outputs

## 15.1 naur status

```text
naur  understanding coverage

  Understanding coverage   41%   (-3% this week)
  Human baseline           78%
  Agent share of code      63%   attribution confidence: high for 81% of agent lines
  Streak                   6 days

  Top debt hotspots (risk x unknown)
   1  src/billing/invoice.ts   computeTotals     w=16.9  agent 100%  R=0.00
   2  src/auth/session.ts      refreshToken      w=12.1  agent  92%  R=0.12
   3  api/routes/orders.py     create_order      w=11.4  agent  88%  R=0.31
   4  src/billing/tax.ts       applyVat          w= 9.8  mixed  54%  R=0.00
   5  src/util/date.ts         parseRange        w= 8.2  agent 100%  R=0.45

  Run "naur drill" for a 5-minute session.
```

## 15.2 Drill terminal UI (ink)

- **Start screen:** minutes, number of drills, streak.

- **Drill screen:** file and function name, syntax-highlighted code, question, keyboard help.

- **Keys:** ↑/↓ move, Enter answer, h hint (structural hint such as "look at the conditions"; AI hint if enabled; using a hint lowers the rating), s skip, q quit and save.

- **Feedback screen:** right or wrong, original versus mutated line, the test that caught it, and the next due date.

- **End screen:** coverage change, streak, and a prompt to run naur card.

- Accessibility: works without colour (--no-color), with a screen reader-friendly plain mode (--plain), and in 80-column terminals.

## 15.3 HTML report

- One self-contained HTML file with no external requests (inline CSS, JS and fonts).

- Treemap of directories sized by total risk and coloured by coverage.

- Hotspot table with filters, coverage-over-time line chart from coverage.jsonl, and agent-share breakdown by agent tool.

- Light and dark themes, printable.

## 15.4 Badge

```text
.naur/badge.json
{ "schemaVersion": 1, "label": "understanding", "message": "62%", "color": "yellowgreen" }

README:
![understanding](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/<owner>/<repo>/main/.naur/badge.json)
```

Colours: \< 40% red, 40–59% orange, 60–79% yellowgreen, ≥ 80% brightgreen. A second badge metric, agent-share, contains no personal data and can be updated by the GitHub Action. agent-share is the default ([badge].metric), because the badge file is committed and personal data never goes into the repository (section 13, rule 8); self, team and team-or-self show understanding coverage when chosen.

## 15.5 Shareable card

- SVG at 1200×630 (the social preview size), optional PNG through @resvg/resvg-js. resvg is the only native dependency allowed (an optional dependency, loaded lazily by --png). If it is not installed, naur card --png explains how to add it, and SVG still works.

- Shows repository name, coverage, change this week, streak, agent share and the naur logo. Never shows code or file names unless --show-hotspot is passed.

- Light and dark themes.

## 15.6 Team view

naur team view prints and the HTML report shows team coverage and two-person coverage per directory (section 9.4). If fewer than 3 members have shared, the view shows only the repository total, so no individual can be singled out.

# 16. Integrations

## 16.1 Claude Code plugin

> **Verify the current plugin format** in the Claude Code documentation at the start of Phase 12. The structure below reflects the plugin layout (manifest, hooks, commands, skills) as of late 2026.

```text
integrations/claude-code-plugin/
  .claude-plugin/plugin.json      # name "naur", version, description
  hooks/hooks.json                # Stop and SessionStart hooks
  hooks/naur-stop.mjs             # counts agent lines added this session
  commands/naur.md                # /naur slash command
  skills/naur/SKILL.md            # how the agent should behave around naur
```

- **Stop hook:** non-blocking. Counts agent-written lines added in the session and, above a threshold (default 50), prints a one-line message: "This session added 214 agent-written lines. Run /naur drill for a quick check." Never blocks, never forces a continuation.

- **SessionStart hook:** if drills are due, prints "3 naur drills due (about 3 minutes)". Can be turned off.

- **/naur command:** runs naur status; /naur drill tells the user to run the drill in their own terminal (the drill must not run inside the agent’s context).

- **Skill:** tells the agent what naur is; to never answer, hint at, or read drill content; to refuse while the drill lock file exists; and to suggest naur status after large changes.

## 16.2 Other agents

naur init --agents-snippet adds a short block (at most 5 lines) to AGENTS.md telling agents not to help with active drills. Research shows long context files can hurt agent performance, so the snippet stays minimal and is opt-in.

## 16.3 GitHub Action

Published as naur-dev/naur-action@v1 from integrations/github-action, running on the current supported Node runtime for JavaScript actions (verify in Phase 13).

```yaml
# .github/workflows/naur.yml
name: naur
on:
  push: { branches: [main] }
  pull_request:
jobs:
  naur:
    runs-on: ubuntu-latest
    permissions: { contents: write, pull-requests: write }
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: naur-dev/naur-action@v1
        with:
          mode: badge,contributor     # badge: agent-share + team badge on main
                                       # contributor: PR comment with check-pr instructions
          comment: true
```

- **Badge mode** (push to main): computes agent share (no personal data) and team coverage from committed team files; commits .naur/badge.json only if it changed.

- **Contributor mode** (pull requests): lists the regions the PR touches and posts one comment asking the author to run npx naur-cli check-pr \<number\> locally. The result is posted back as a PR comment and label naur:checked. It never blocks the merge.

## 16.4 Contributor mode: honest limits

> Contributor mode is a **comprehension check, not a bot filter**. A determined person could ask an agent to solve the drill. The PR comment says so. Its value is that genuine contributors learn the code they change, and maintainers get a signal they did not have before. It is also a research feature: does it change PR quality?

## 16.5 VS Code extension

- Published to the VS Code Marketplace and Open VSX as naur-dev.naur. Uses the same core library.

- **Gutter:** marks agent-written lines; optional heat colouring by your retrievability.

- **CodeLens** above each region: "agent 92% · understood 31% · Drill this".

- **Status bar:** repository coverage; click to open the report.

- **Drill panel** (webview): the same drills as the terminal, keyboard-first. Mutated code exists only inside the webview, never in an editor buffer.

- **Commands:** naur: Status, Drill, Prepare, Report, Mark as agent-written, Mark as human-written.

- Settings mirror config.toml; repository config wins.

# 17. Optional AI layer

- Off by default. Enabled with \[ai\] enabled = true plus a provider and key.

- Providers: Anthropic, OpenAI, Ollama (local), any OpenAI-compatible endpoint. Implemented with plain fetch behind one small interface, so no provider SDK is required.

- **Allowed uses:** grading explain drills; natural-language hints; a short "why this matters" note after a wrong answer.

- **Forbidden uses:** scoring spot-the-bug, call-path or predict-output drills; choosing what counts as agent-written.

- Every request is logged locally (time, provider, model, purpose, byte count, not content) so users can audit it with naur doctor --ai.

- With Ollama, everything stays on the machine, and send_code confirmation is still shown once.

# 18. Technology stack

> **Pin the latest stable versions at the time of Phase 0** and record them in PROGRESS.md. This guide names libraries, not version numbers, because versions move quickly.

| **Concern** | **Choice** | **Why** |
|----|----|----|
| Runtime | Node.js 22 LTS or newer | Older LTS lines have reached end of life; 22 and 24 are the CI targets |
| Language | TypeScript (strict), ES modules | TypeScript is the most-used language on GitHub; one language for every front end |
| Monorepo | pnpm workspaces, TypeScript project references | Fast, strict dependency isolation |
| Build | tsdown (libraries, CLI); tsdown, esbuild or ncc (action, extension) | Single-file bundles where needed. tsdown replaced tsup in Phase 0 because tsup is no longer maintained |
| Tests | vitest; @vscode/test-electron for the extension | Fast, TypeScript-native |
| Parsing | web-tree-sitter with prebuilt WASM grammars | No native build; works with npx everywhere |
| Git | The git binary via execa | Exact behaviour, handles huge repos |
| SQLite logs | sql.js (WASM) | Reads Cursor and other SQLite stores without native modules |
| Spaced repetition | ts-fsrs | Maintained FSRS implementation |
| CLI and UI | commander, ink (React for terminals), a syntax highlighter that works in terminals | Rich interactive drills |
| Config and validation | smol-toml, zod | Small and strict |
| Card PNG | @resvg/resvg-js as an optional dependency | PNG only when installed; SVG always works |
| Docs | VitePress on GitHub Pages | Simple, fast, free |
| Release | Changesets, npm provenance, vsce and ovsx | Trustworthy, automated releases |

# 19. Repository structure

```text
naur/
  packages/
    core/            types.ts, coverage.ts, risk.ts, scheduler.ts, store/, session.ts
    attribution/     git/, trailers.ts, marks.ts, match.ts, adapters/<agent>.ts,
                     data/agents.json, FORMATS.md
    lang-ts/  lang-js/  lang-python/  lang-rust/  lang-go/  lang-java/  lang-csharp/
                     queries/*.scm, mutators.ts, tests.ts, grammar/*.wasm
    drills/          mutate/, worktree.ts, runners/, spot-bug.ts, call-path.ts,
                     predict-output.ts, explain.ts, prepare.ts
    ai/              provider.ts, anthropic.ts, openai.ts, ollama.ts, compatible.ts
    report/          html/, badge.ts, card/, team.ts
    cli/             bin/naur.ts, commands/*.ts, ui/*.tsx
  integrations/
    claude-code-plugin/
    github-action/
    vscode/
  fixtures/          make-fixtures.ts, repos/, agent-logs/<agent>/
  research/          protocol/, consent/, prereg/, analysis/
  docs/              IMPLEMENTATION.md, site/ (VitePress)
  examples/demo-repo/
  CLAUDE.md  PROGRESS.md  README.md  CONTRIBUTING.md  SECURITY.md  LICENSE
```

# 20. CLAUDE.md (copy into the repository root)

Create this file in Phase 0 exactly as written. Keep it short: Claude Code reads it at the start of every session, and long context files can make agents slower and less accurate.

**CLAUDE.md**

```markdown
# naur

naur measures how much of a codebase a human understands ("understanding
coverage") and helps them catch up with short drills. The full specification
is docs/IMPLEMENTATION.md. When this file and the spec disagree, the spec wins;
tell the user about the conflict.

## Commands
- pnpm install            install
- pnpm -w build           build all packages
- pnpm -w lint            lint
- pnpm -w typecheck       type check
- pnpm -w test            all tests
- pnpm naur <args>        run the CLI from source

## Architecture (see spec section 5)
packages/core          types, coverage, risk, scheduler, storage (pure, no I/O
                       except through injected interfaces)
packages/attribution   git layer, trailers, agent log adapters
packages/lang-*        one package per language (LanguagePlugin)
packages/drills        mutation engine, worktree runner, drill generators
packages/ai            optional providers
packages/report        html, badge, card, team
packages/cli           commands and ink UI
integrations/*         claude-code-plugin, github-action, vscode

## Non-negotiable rules
1. Never modify the user's working tree. naur writes only .naur/**, plus
   .gitignore and AGENTS.md during init after the user confirms. Mutants run
   only in temporary git worktrees under the OS temp dir, always cleaned up.
2. Never write mutated source text to disk outside that temp worktree,
   and never keep it after verification.
3. Objective drills are scored without AI. AI is optional and off by default.
4. No network requests unless [ai].enabled is true, or the user runs an
   explicit publishing command (check-pr --post, the GitHub Action).
   No telemetry, ever.
5. Personal learning data lives in the OS data dir, never in the repo.
6. Agent logs are read-only.
7. No native dependencies. Use WASM (web-tree-sitter, sql.js). One exception:
   @resvg/resvg-js as an optional dependency, loaded only by card --png;
   SVG must always work without it. API keys come from env vars only.
8. Every file read from disk is validated with zod and carries schemaVersion.
9. Deterministic output: same inputs give byte-identical --json output.
10. Cross-platform: POSIX paths internally; test on Windows paths.

## Code style
- TypeScript strict, ES modules, Node 22+.
- Small pure functions in core; side effects at the edges.
- No "any". No default exports. Named errors with actionable messages.
- Every public function has a test. Golden tests for parsers and reports.

## Workflow
- One build phase per session (spec section 22). Plan mode first.
- Tests first. Do not mark a phase done until every acceptance
  criterion is proven by a test or a recorded manual check.
- After each phase: review subagent, PROGRESS.md entry, one commit.
- If a fact in the spec may be outdated (agent log formats, plugin format,
  action runtime, library APIs), verify it before coding and record the
  source in PROGRESS.md.
```

# 21. Testing strategy

## 21.1 Test layers

| **Layer** | **What** | **Where** |
|----|----|----|
| Unit | Formulas, matching, operators, rating mapping, schema validation | next to each module |
| Golden | Region extraction, attribution labels, report HTML, card SVG | fixtures/ with expected JSON |
| Fixture repos | Generated git repos with known trailers, agent logs and test suites in all 7 languages | fixtures/make-fixtures.ts |
| Property | Retrievability decreases over time; coverage stays between 0 and 1; IDs are stable under moves | core |
| End to end | Packed CLI on fixture repos: init, status, prepare, drill (through a pseudo-terminal), report | packages/cli/e2e |
| Safety | Working tree unchanged; no mutant text on disk; no network without AI; exports anonymised | packages/\*/safety.test.ts |
| Integration | Claude Code plugin, GitHub Action (test repo), VS Code extension | integrations/\* |

## 21.2 Performance budgets (CI, standard runner)

| **Operation**                    | **Budget** |
|----------------------------------|------------|
| naur status, 50k-line repo, cold | \< 10 s    |
| naur status, warm cache          | \< 2 s     |
| Drill start when prepared        | \< 3 s     |
| Parsing 50k lines (any language) | \< 5 s     |
| Memory, 200k-line repo           | \< 1 GB    |

## 21.3 Coverage of the code itself

Target at least 85% line coverage for core, attribution and drills, and 70% elsewhere. And yes: run naur on itself and show the understanding badge in the README.

# 22. Build phases with Claude Code prompts

Seventeen phases, in order. Each has a goal, the sections to read, tasks, acceptance criteria and a ready-to-paste prompt. Phases 1–2 and 4–5 can overlap if you run two Claude Code sessions in separate git worktrees, but merge them in order.

| **Phase** | **Name** | **Weeks (approx.)** |
|----|----|----|
| 0 | Repository, tooling and CI | 0.5 |
| 1 | Language layer: TS, JS, Python | 1 |
| 2 | Language layer: Rust, Go, Java, C# | 0.5 |
| 3 | Git layer, trailers and manual marks | 0.5 |
| 4 | Agent logs: Claude Code and Codex | 1 |
| 5 | Agent logs: Cursor, Gemini CLI, OpenCode, Copilot CLI | 0.5 |
| 6 | Risk, coverage, status and doctor | 1 |
| 7 | Mutation engine and spot-the-bug drill | 1.5 |
| 8 | Call graph, call-path and predict-output drills | 1 |
| 9 | Scheduler and drill terminal UI | 1 |
| 10 | AI layer and explain drill | 0.5 |
| 11 | Report, badge, card and team view | 1 |
| 12 | Claude Code plugin and AGENTS.md snippet | 0.5 |
| 13 | GitHub Action and contributor mode | 0.5 |
| 14 | VS Code extension | 1 |
| 15 | Research kit | 0.5 |
| 16 | Hardening, docs, demo and dogfooding | 1 |

## Phase 0: Repository, tooling and CI

**Goal:** A working monorepo where an empty naur CLI can be packed, installed and run on all three operating systems.

**Read first:** sections 18, 19, 20, 21, 23.

**Tasks**

- pnpm workspace with all packages from section 19 as empty shells; strict TypeScript project references; tsdown builds.

- Lint and format (ESLint + Prettier, or Biome), typecheck, test (vitest) scripts at the root.

- GitHub Actions CI: matrix ubuntu/macos/windows × Node 22 and 24; lint, typecheck, test, pack-and-run smoke test.

- Changesets for versioning; MIT LICENSE; CONTRIBUTING.md; CODE_OF_CONDUCT.md; SECURITY.md; issue and PR templates.

- CLAUDE.md (section 20) and an empty PROGRESS.md.

**Acceptance criteria**

- pnpm -w build && npm pack in packages/cli, then npx ./naur-\*.tgz --version prints the version on all CI runners.

- CI is green on all 6 matrix jobs.

**Claude Code prompt: Phase 0**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 18, 19, 20, 21, 23.
We are doing Phase 0: Repository, tooling and CI.
Goal: A working monorepo where an empty naur CLI can be packed, installed and run on all three operating systems.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-0): repository, tooling and ci

Acceptance criteria:
- pnpm -w build && npm pack in packages/cli, then npx ./naur-*.tgz --version prints the version on all CI runners.
- CI is green on all 6 matrix jobs.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 1: Language layer: TS, JS, Python

**Goal:** Extract regions accurately for the first three languages.

**Read first:** sections 5.3, 7.

**Tasks**

- WASM grammar loader with pinned versions and checksum verification; grammars shipped inside the package.

- LanguagePlugin for ts, js and python: region queries, qualified names, stable IDs, content hashes, test-file globs, test command detection.

- Fixture generator fixtures/make-fixtures.ts that writes deterministic sample files with an expected-regions JSON.

- Golden tests: at least 20 fixture files per language.

**Acceptance criteria**

- 100% of expected regions found and no false regions on all golden fixtures.

- Region IDs stay the same when a function is moved within its file.

- Parsing a 50,000-line TypeScript repository takes under 5 seconds on CI.

**Claude Code prompt: Phase 1**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 5.3, 7.
We are doing Phase 1: Language layer: TS, JS, Python.
Goal: Extract regions accurately for the first three languages.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-1): language layer: ts, js, python

Acceptance criteria:
- 100% of expected regions found and no false regions on all golden fixtures.
- Region IDs stay the same when a function is moved within its file.
- Parsing a 50,000-line TypeScript repository takes under 5 seconds on CI.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 2: Language layer: Rust, Go, Java, C#

**Goal:** The same quality for the remaining four languages.

**Read first:** sections 7.

**Tasks**

- Four more LanguagePlugins with queries, qualified names (impl blocks, receivers, classes, namespaces), test globs and test command detection.

- Golden fixtures (at least 20 per language) including overloads, nested functions, generics and test modules.

**Acceptance criteria**

- Same gates as Phase 1 for each language.

- Overloads in Java and C# get distinct stable IDs.

**Claude Code prompt: Phase 2**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 7.
We are doing Phase 2: Language layer: Rust, Go, Java, C#.
Goal: The same quality for the remaining four languages.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-2): language layer: rust, go, java, c#

Acceptance criteria:
- Same gates as Phase 1 for each language.
- Overloads in Java and C# get distinct stable IDs.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 3: Git layer, trailers and manual marks

**Goal:** Line-level attribution from git evidence and manual marks.

**Read first:** sections 6.1, 6.3, 6.4, 6.5, 12.

**Tasks**

- Git wrapper using the git binary (execa): ls-files, blame --line-porcelain, log with trailers, working-tree diff, first-commit SHA, remote URL.

- agents.json trailer and bot patterns (verify current trailer formats of each tool first and record sources in a comment).

- .naur/marks.toml read and write; naur mark and naur unmark commands.

- Region attribution (agent share, state, confidence) and the attribution cache keyed by blob SHA.

- Fixture repos created by script with commits carrying known trailers and bot authors.

**Acceptance criteria**

- On the fixture repos, line labels match the ground truth for 100% of trailer and manual cases.

- A second run on an unchanged repo reads only the cache (verified with a spy).

**Claude Code prompt: Phase 3**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 6.1, 6.3, 6.4, 6.5, 12.
We are doing Phase 3: Git layer, trailers and manual marks.
Goal: Line-level attribution from git evidence and manual marks.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-3): git layer, trailers and manual marks

Acceptance criteria:
- On the fixture repos, line labels match the ground truth for 100% of trailer and manual cases.
- A second run on an unchanged repo reads only the cache (verified with a spy).

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 4: Agent logs: Claude Code and Codex

**Goal:** High-confidence attribution from the two most common agents.

**Read first:** sections 6.2, 6.3.

**Tasks**

- Capture real sample sessions from Claude Code and Codex on a scratch repo, anonymise them, and commit them as fixtures **before** writing parsers.

- AgentAdapters: locate logs for the current repo (encoded working directory for Claude Code, session cwd field for Codex), stream-parse JSONL, emit WriteEvents.

- Fingerprint matching against blame (section 6.3) including uncommitted lines and human edits after agent writes.

- Windows path handling.

**Acceptance criteria**

- At least 95% line-level accuracy against a hand-labelled fixture repo built from the captured sessions.

- Malformed or truncated log lines are skipped with a warning, never a crash.

**Claude Code prompt: Phase 4**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 6.2, 6.3.
We are doing Phase 4: Agent logs: Claude Code and Codex.
Goal: High-confidence attribution from the two most common agents.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-4): agent logs: claude code and codex

Acceptance criteria:
- At least 95% line-level accuracy against a hand-labelled fixture repo built from the captured sessions.
- Malformed or truncated log lines are skipped with a warning, never a crash.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 5: Agent logs: Cursor, Gemini CLI, OpenCode, Copilot CLI

**Goal:** Cover the remaining agent tools.

**Read first:** sections 6.2.

**Tasks**

- For each tool: install it, run a scripted session on a scratch repo, find where it stores sessions, capture and anonymise a sample, document the format in packages/attribution/FORMATS.md.

- SQLite reading through sql.js (WASM) for Cursor and any other SQLite stores.

- Adapters with the same tests as Phase 4.

**Acceptance criteria**

- Each adapter has a real captured fixture and at least 95% accuracy on it.

- If a tool does not store enough information to attribute lines, the adapter is still shipped as "session detection only" and doctor says so. Record this in PROGRESS.md.

**Claude Code prompt: Phase 5**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 6.2.
We are doing Phase 5: Agent logs: Cursor, Gemini CLI, OpenCode, Copilot CLI.
Goal: Cover the remaining agent tools.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-5): agent logs: cursor, gemini cli, opencode, copilot cli

Acceptance criteria:
- Each adapter has a real captured fixture and at least 95% accuracy on it.
- If a tool does not store enough information to attribute lines, the adapter is still shipped as "session detection only" and doctor says so. Record this in PROGRESS.md.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 6: Risk, coverage, status and doctor

**Goal:** The headline number.

**Read first:** sections 8, 9, 14, 15.1.

**Tasks**

- Churn per region from git log line ranges; test-gap detection; fan-in (temporary simple version until the call graph in Phase 8).

- Risk weights, coverage, human baseline with author prior, breakdowns, hotspots, coverage.jsonl snapshots.

- Card store (JSONL) with schema versions and migrations; data-dir resolution per OS; repo ID.

- naur init, naur status (text and --json), naur doctor, naur config.

**Acceptance criteria**

- Formula unit tests with hand-calculated expected values, including the two worked examples in section 8.

- Same input gives byte-identical --json output.

- naur status on a 50,000-line repo: under 10 s cold, under 2 s warm.

**Claude Code prompt: Phase 6**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 8, 9, 14, 15.1.
We are doing Phase 6: Risk, coverage, status and doctor.
Goal: The headline number.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-6): risk, coverage, status and doctor

Acceptance criteria:
- Formula unit tests with hand-calculated expected values, including the two worked examples in section 8.
- Same input gives byte-identical --json output.
- naur status on a 50,000-line repo: under 10 s cold, under 2 s warm.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 7: Mutation engine and spot-the-bug drill

**Goal:** Verified planted bugs for all seven languages.

**Read first:** sections 10.1, 10.6, 13.

**Tasks**

- Mutation operators from the table in 10.1, implemented on syntax trees for every language, with exclusion rules.

- Temporary worktree runner, related-test selection, structured result parsing (JUnit, go test -json, TRX, cargo text), killed / rejected / survived classification, crash-safe cleanup.

- Mutant cache storing operator ID and location only; the spot-the-bug drill generator with the test-choice follow-up.

- naur prepare with a job pool.

**Acceptance criteria**

- Every operator has tests per applicable language showing it produces exactly one change.

- The user’s working tree is byte-identical before and after prepare (checked with a hash of every file).

- No mutated source text appears anywhere on disk after prepare (test greps the cache and temp dirs).

- On fixture projects with test suites in all 7 languages, at least one killed mutant is produced per tested region.

**Claude Code prompt: Phase 7**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 10.1, 10.6, 13.
We are doing Phase 7: Mutation engine and spot-the-bug drill.
Goal: Verified planted bugs for all seven languages.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-7): mutation engine and spot-the-bug drill

Acceptance criteria:
- Every operator has tests per applicable language showing it produces exactly one change.
- The user’s working tree is byte-identical before and after prepare (checked with a hash of every file).
- No mutated source text appears anywhere on disk after prepare (test greps the cache and temp dirs).
- On fixture projects with test suites in all 7 languages, at least one killed mutant is produced per tested region.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 8: Call graph, call-path and predict-output drills

**Goal:** The other two objective drills.

**Read first:** sections 10.2, 10.3.

**Tasks**

- Call graph with the resolution rules in 10.3; replace the temporary fan-in from Phase 6.

- Literal assertion queries for every language; predict-output drill with decoys from killed-mutant "received" values and type-aware near misses.

- Call-path drill with the 90% resolution rule.

**Acceptance criteria**

- Call graph precision of at least 95% on fixtures (no wrong edges); unresolved calls are dropped, not guessed.

- Every predict-output drill has exactly one correct option and at least 3 distinct decoys.

**Claude Code prompt: Phase 8**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 10.2, 10.3.
We are doing Phase 8: Call graph, call-path and predict-output drills.
Goal: The other two objective drills.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-8): call graph, call-path and predict-output drills

Acceptance criteria:
- Call graph precision of at least 95% on fixtures (no wrong edges); unresolved calls are dropped, not guessed.
- Every predict-output drill has exactly one correct option and at least 3 distinct decoys.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 9: Scheduler and drill terminal UI

**Goal:** A complete, pleasant 5-minute session.

**Read first:** sections 10.5, 11, 15.2.

**Tasks**

- FSRS integration via ts-fsrs (check the current API), rating mapping, partial forgetting on code change.

- Session builder, streaks, end-of-session summary.

- ink UI: start, drill, feedback and end screens; keyboard handling; --plain and --no-color modes; drill lock file.

**Acceptance criteria**

- An end-to-end test drives a full session through a pseudo-terminal and checks the reviews and coverage change recorded.

- Retrievability falls correctly over simulated time (property test).

- The UI renders correctly at 80 columns.

**Claude Code prompt: Phase 9**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 10.5, 11, 15.2.
We are doing Phase 9: Scheduler and drill terminal UI.
Goal: A complete, pleasant 5-minute session.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-9): scheduler and drill terminal ui

Acceptance criteria:
- An end-to-end test drives a full session through a pseudo-terminal and checks the reviews and coverage change recorded.
- Retrievability falls correctly over simulated time (property test).
- The UI renders correctly at 80 columns.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 10: AI layer and explain drill

**Goal:** Optional AI with strict guardrails.

**Read first:** sections 10.4, 13, 17.

**Tasks**

- Provider interface and four providers using plain fetch; keys from environment variables only.

- send_code gate with one-time confirmation per repository; local request audit log; naur doctor --ai.

- Explain drill with rubric and 0–3 grading; AI hints; naur explain.

**Acceptance criteria**

- With AI disabled, a test proves no network call happens across every command except the explicit publishing commands (check-pr --post).

- Explain reviews are stored with subjective: true and never rated Easy.

**Claude Code prompt: Phase 10**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 10.4, 13, 17.
We are doing Phase 10: AI layer and explain drill.
Goal: Optional AI with strict guardrails.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-10): ai layer and explain drill

Acceptance criteria:
- With AI disabled, a test proves no network call happens across every command except the explicit publishing commands (check-pr --post).
- Explain reviews are stored with subjective: true and never rated Easy.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 11: Report, badge, card and team view

**Goal:** Everything people will share.

**Read first:** sections 9.4, 15.3–15.6.

**Tasks**

- Self-contained HTML report with treemap, hotspots, history chart and themes.

- naur badge with colour bands and metrics; naur card SVG plus optional PNG.

- naur team share and naur team view with the minimum-3-members rule.

**Acceptance criteria**

- The HTML report makes zero network requests (checked with a headless browser test).

- Badge JSON renders on shields.io (manual check recorded in PROGRESS.md).

- Card snapshot tests for both themes.

**Claude Code prompt: Phase 11**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 9.4, 15.3–15.6.
We are doing Phase 11: Report, badge, card and team view.
Goal: Everything people will share.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-11): report, badge, card and team view

Acceptance criteria:
- The HTML report makes zero network requests (checked with a headless browser test).
- Badge JSON renders on shields.io (manual check recorded in PROGRESS.md).
- Card snapshot tests for both themes.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 12: Claude Code plugin and AGENTS.md snippet

**Goal:** naur appears naturally where agents work.

**Read first:** sections 16.1, 16.2.

**Tasks**

- Read the current Claude Code plugin, hooks and skills documentation first.

- Plugin manifest, Stop and SessionStart hooks, /naur command, skill with the anti-cheat rules.

- naur init --agents-snippet.

**Acceptance criteria**

- Installed locally, the Stop hook prints the message after a session that added more than 50 agent lines, and stays silent otherwise.

- With the lock file present, the skill makes the agent refuse to discuss drill content (manual test script in PROGRESS.md).

**Claude Code prompt: Phase 12**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 16.1, 16.2.
We are doing Phase 12: Claude Code plugin and AGENTS.md snippet.
Goal: naur appears naturally where agents work.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-12): claude code plugin and agents.md snippet

Acceptance criteria:
- Installed locally, the Stop hook prints the message after a session that added more than 50 agent lines, and stays silent otherwise.
- With the lock file present, the skill makes the agent refuse to discuss drill content (manual test script in PROGRESS.md).

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 13: GitHub Action and contributor mode

**Goal:** Repository-level automation.

**Read first:** sections 16.3, 16.4.

**Tasks**

- JavaScript action bundled with ncc or esbuild; badge and contributor modes; naur check-pr with --post using the GitHub API.

- Example workflow and a test repository on GitHub to run it end to end.

**Acceptance criteria**

- In the test repository, a push updates the agent-share badge, and a PR receives exactly one comment and the label after check-pr --post.

- The action never fails a workflow because of a low score.

**Claude Code prompt: Phase 13**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 16.3, 16.4.
We are doing Phase 13: GitHub Action and contributor mode.
Goal: Repository-level automation.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-13): github action and contributor mode

Acceptance criteria:
- In the test repository, a push updates the agent-share badge, and a PR receives exactly one comment and the label after check-pr --post.
- The action never fails a workflow because of a low score.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 14: VS Code extension

**Goal:** naur inside the editor.

**Read first:** sections 16.5.

**Tasks**

- Extension using the core library: gutter decorations, CodeLens, status bar, drill webview, commands, settings.

- Packaging for the VS Code Marketplace and Open VSX.

**Acceptance criteria**

- Extension tests (VS Code test runner) cover activation, CodeLens and a full drill in the webview.

- Mutated code never appears in an editor buffer (test).

**Claude Code prompt: Phase 14**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 16.5.
We are doing Phase 14: VS Code extension.
Goal: naur inside the editor.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-14): vs code extension

Acceptance criteria:
- Extension tests (VS Code test runner) cover activation, CodeLens and a full drill in the webview.
- Mutated code never appears in an editor buffer (test).

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 15: Research kit

**Goal:** Everything the studies need.

**Read first:** sections 24.

**Tasks**

- naur export --research --consent-id with the anonymisation rules in 24.6.

- naur research task: timed debugging tasks built from killed mutants, AI-off check, time-to-green measurement.

- research/ folder: protocol, consent and information sheet templates, pre-registration draft, analysis notebooks with synthetic data.

**Acceptance criteria**

- A privacy test proves exports contain no code, file names or emails.

- The analysis notebook runs end to end on synthetic data and produces every planned figure.

**Claude Code prompt: Phase 15**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 24.
We are doing Phase 15: Research kit.
Goal: Everything the studies need.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-15): research kit

Acceptance criteria:
- A privacy test proves exports contain no code, file names or emails.
- The analysis notebook runs end to end on synthetic data and produces every planned figure.

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

## Phase 16: Hardening, docs, demo and dogfooding

**Goal:** Launch quality.

**Read first:** sections 13, 21, 26.

**Tasks**

- Security review against every rule in section 13 (by a review subagent and by you).

- Performance budgets from section 21; cross-platform manual run on Windows, macOS and Linux.

- Docs site (VitePress) on GitHub Pages; README from section 26.2; demo repository; terminal GIF recorded with vhs.

- Run naur on the naur repository itself and publish the badge.

**Acceptance criteria**

- All CI green; all performance budgets met; every section 13 rule has a passing test or a documented manual check.

- A new user goes from npx naur-cli init to finishing a drill in under 3 minutes (timed with 3 testers).

**Claude Code prompt: Phase 16**

```text
Read CLAUDE.md and docs/IMPLEMENTATION.md sections 13, 21, 26.
We are doing Phase 16: Hardening, docs, demo and dogfooding.
Goal: Launch quality.

1. Enter plan mode. Propose a plan that lists files to create or change,
   the tests you will write first, and how each acceptance criterion
   below will be proven. Wait for my approval.
2. Write the failing tests first, then implement until they pass.
3. Run: pnpm -w lint && pnpm -w typecheck && pnpm -w test
4. Use a review subagent to check the diff against the guide sections
   above and against the rules in CLAUDE.md. Fix every finding.
5. Append a PROGRESS.md entry (built / deferred / risks), then commit:
   feat(phase-16): hardening, docs, demo and dogfooding

Acceptance criteria:
- All CI green; all performance budgets met; every section 13 rule has a passing test or a documented manual check.
- A new user goes from npx naur-cli init to finishing a drill in under 3 minutes (timed with 3 testers).

Do not start the next phase. Do not skip or weaken any criterion;
if one cannot be met, stop and explain why.
```

# 23. CI/CD and release

- **CI** on every push and PR: lint, typecheck, test on ubuntu, macos and windows with Node 22 and 24; end-to-end tests on the packed CLI; CodeQL; Dependabot.

- **Versioning:** Changesets. All packages release together as 1.0.0 at launch.

- **npm:** publish naur-cli (the CLI; its command is naur) and @naur/\* (libraries) with provenance from GitHub Actions. Reserve the names on day 1 of Phase 0.

- **VS Code:** publish with vsce to the Marketplace and ovsx to Open VSX from the same workflow.

- **GitHub Action:** release tags v1.0.0 and moving v1; list it on the GitHub Marketplace.

- **Claude Code plugin:** publish from the repository and document installation in the README.

- **Docs:** deploy VitePress to GitHub Pages on every release.

- **Release checklist:** changelog reviewed, docs updated, demo GIF current, smoke test of npx naur-cli@latest init on a clean machine.

# 24. Research plan

**Working title:** \*Understanding Coverage: Measuring and Repaying Comprehension Debt in Agent-Written Codebases.\*

## 24.1 Research questions

| **RQ** | **Question** | **Study** |
|----|----|----|
| RQ1 | Does understanding coverage predict how well a developer can debug a region without AI help? (validity) | Study 1 |
| RQ2 | How quickly does understanding coverage fall as developers delegate more to agents? (decay) | Studies 1 and 3 |
| RQ3 | Do 5-minute daily drills improve unaided debugging compared with spending the same time reading the code? (intervention) | Study 2 |
| RQ4 | Does contributor mode change the quality of incoming pull requests? (exploratory) | Study 3 |

## 24.2 Ethics first (start in week 0)

- Apply to the ethics review committee of the institution hosting each study, before recruiting anyone. Approval often takes several weeks.

- Participation is voluntary and has no effect on grades or assessment. Students taught by any member of the research team are recruited by someone else, to avoid pressure.

- Written informed consent with a plain-language information sheet (templates in research/consent/).

- Data is pseudonymised at collection with a consent ID; the key linking IDs to names is stored offline by the principal investigator and destroyed after analysis.

- Participants can withdraw at any time, and their data is deleted on request.

- If a supervisor or faculty member is available, ask them to be a co-investigator. It strengthens the ethics application and the paper.

## 24.3 Study 1: validity (observational)

- **Participants:** about 40 computing students or junior developers with basic experience of the task language.

- **Procedure:** each builds a small, specified web API with Claude Code over 2 weeks, with naur installed in measurement-only mode (no drills). At the end, naur research task gives 6 debugging tasks: planted bugs in regions with a range of coverage scores, with AI tools disabled and timed until tests go green (maximum 10 minutes each).

- **Measures:** time to fix, success, region coverage at task time, agent share, region size, participant experience (pre-survey).

- **Analysis:** mixed-effects survival or regression model, time ~ coverage + loc + experience + (1 \| participant) + (1 \| region). Hypothesis H1: higher coverage predicts faster, more successful fixes.

## 24.4 Study 2: intervention (randomised controlled trial)

- **Design:** two arms, randomised at participant level, stratified by experience. Pre-registered on OSF before data collection.

- **Arms:** (A) naur drills for 5 minutes a day; (B) active control: 5 minutes a day reading a naur-selected region of their own code (same exposure, no retrieval practice).

- **Duration:** 3 weeks of agent-assisted project work.

- **Primary outcome:** unaided debugging success and time on 6 held-out planted bugs at the end.

- **Secondary outcomes:** a comprehension quiz on their own codebase (code reading, conceptual, debugging items), self-reported understanding, retention after 2 more weeks.

- **Sample size:** about 45 per arm (90 total) detects a medium effect (d ≈ 0.6) with 80% power at α = 0.05 in a two-sided comparison. Repeated measures in a mixed model will add power; recruit about 100 to allow for drop-out.

- **Analysis:** intention-to-treat; mixed-effects model with arm × time; report effect sizes with confidence intervals.

## 24.5 Study 3: in the wild (opt-in)

- After launch, users can opt in with naur export --research and send the file to a study email address or upload form.

- Analyses: coverage decay curves against agent share; drill completion and retention; contributor-mode PR outcomes in repositories that enable it.

- Covered by the same ethics approval if possible; otherwise a separate application.

## 24.6 Anonymised export format

- Included: consent ID, naur version, language, per-region numeric features (loc, churn, fan-in, test gap, agent share, attribution confidence), salted region hashes, every review (type, operator class, correct, hint, time, rating, R before), coverage snapshots.

- Never included: code, file or function names, paths, commit messages, emails, remote URLs, free-text explain answers.

- Salt is per export, so exports from different studies cannot be joined.

## 24.7 Threats to validity to address in the paper

- Attribution errors (report accuracy on the labelled fixture set; sensitivity analysis excluding low-confidence regions).

- Planted bugs are not real bugs (compare with a small set of real historical bugs from fixture projects).

- Student samples may not generalise to professionals (Study 3 helps).

- Practice effects on the debugging tasks (counterbalanced task order, held-out tasks).

# 25. Paper outline

| **Section** | **Content** |
|----|----|
| Abstract | Problem, metric, tool, two studies, key numbers |
| 1\. Introduction | Agents write more code; understanding falls; no standard measure. Contributions: (1) the understanding-coverage metric with memory decay, (2) objective, mutation-based measurement, (3) open-source tool, (4) validity study, (5) randomised trial |
| 2\. Background | Naur’s theory building; comprehension and cognitive debt; AI and skill formation; mutation testing; spaced repetition and retrieval practice |
| 3\. The metric | Attribution, risk weights, FSRS retrievability, formula, properties |
| 4\. The tool | Architecture, drills, safety and privacy design |
| 5\. Study 1 | Method, results (figure: coverage vs time to fix), discussion |
| 6\. Study 2 | Method, results (figure: debugging outcomes by arm), retention |
| 7\. Discussion | Implications for developers, educators, maintainers and tool builders |
| 8\. Threats to validity | From 24.7 |
| 9\. Related work | PR quiz tools, comprehension-debt measures, agent studies |
| 10\. Conclusion | Plus artefact availability: tool, data, analysis scripts |

**Publishing path:** an arXiv preprint after Study 1 (with the tool launch or soon after), then a full submission with both studies. Candidate venues: FSE, ICSE (research or education track), CHI, SIGCSE, EASE. Check each venue’s current call for papers and deadlines when Study 2 is under way. Submit the artefact for artefact evaluation if the venue offers it.

# 26. Launch plan

## 26.1 Before launch (weeks 13–14)

- Private pilot results (week 6 pilot with 10 students, repeated on the near-final build) ready to quote in the README.

- Demo repository with real agent-written code and a test suite in TypeScript and Python.

- Terminal GIF (vhs) under 20 seconds: naur status → one drill → coverage goes up.

- Docs site live; README in final form; 10 "good first issue" tickets (new mutation operator, new trailer pattern, new language query).

- Social preview image (the card) set on the repository.

- Prepared posts for each channel, written in your own words.

## 26.2 README skeleton

**README.md**

```markdown
<p align="center"><img src="docs/logo.svg" width="96"></p>
<h1 align="center">naur</h1>
<p align="center"><b>Code coverage for human understanding.</b><br>
Your agent writes the code. naur measures how much of it you still
understand, and helps you catch up in 5 minutes a day.</p>

[demo GIF: naur status -> naur drill -> coverage goes up]

## Quick start
npx naur-cli init
naur status
naur drill

## Why
- <one line on the skill-formation research, with link>
- <one line on agent share of code today, with link>
- <pilot result: "In our pilot with N students, ...">

## How it works
1. Finds agent-written code (git trailers + Claude Code, Codex, Cursor,
   Gemini CLI, OpenCode, Copilot logs)
2. Weights it by risk
3. Plants one small bug, checks your tests catch it, asks you to spot it
4. Schedules reviews with spaced repetition. Coverage fades if you stop.

## Private by design
No account. No telemetry. Your code never leaves your machine.

## Integrations
Claude Code plugin | VS Code | GitHub Action | 7 languages

## Research
Paper: <arXiv link>  |  Cite: <BibTeX>

## Badge
![understanding](https://img.shields.io/endpoint?url=...)
```

## 26.3 Launch day

- Pick a Tuesday, Wednesday or Thursday.

- Post "Show HN: naur – code coverage for human understanding" at about 8–9 am US Eastern (about 6:30–7:30 pm in Sri Lanka). Stay online for 4–6 hours to answer every comment.

- Same day: r/programming and relevant subreddits, X, LinkedIn, dev.to article, Sri Lankan and Indian developer communities, university groups.

- GitHub Trending ranks by stars gained per day, so concentrate all posting on one day.

- Never buy, swap or ask for stars in exchange for anything. GitHub removes fake stars, and it would damage the research.

## 26.4 After launch

- Reply to every issue within 24 hours for the first month.

- Weekly patch releases with visible changelogs.

- Second wave: the arXiv preprint and a blog post with the first decay curves.

- Third wave: Study 2 results.

# 27. Timeline

Estimates assume about 25–35 hours per week of focused work with Claude Code. Adjust the dates to your study calendar.

| **Weeks** | **Build** | **Research and launch** |
|----|----|----|
| 0 | Reserve npm names and GitHub org naur-dev; create repository | Submit ethics application; find a co-investigator |
| 1–2 | Phases 0–2 (repo, 7 languages) | Draft consent forms and protocol |
| 3–4 | Phases 3–5 (all attribution sources) |  |
| 5–6 | Phases 6–7 (coverage, mutation engine) | Week 6: private pilot with 10 students on a dev build |
| 7–8 | Phases 8–9 (other drills, scheduler, terminal UI) | Fix pilot findings |
| 9–10 | Phases 10–11 (AI layer, report, badge, card, team) | Pre-register Study 2 on OSF |
| 11–12 | Phases 12–14 (Claude Code plugin, Action, VS Code) | Recruit Study 1 participants |
| 13–14 | Phases 15–16 (research kit, hardening, docs, demo) | Repeat pilot on near-final build; prepare launch posts |
| **15** | **Launch v1.0** | Start Study 1 |
| 16–17 | Patch releases | Study 1 runs (2 weeks + tasks) |
| 18–19 | Patch releases | Analyse Study 1; arXiv preprint; second launch wave |
| 20–23 | v1.1 from user feedback | Study 2 (3 weeks + follow-up) |
| 24–26 |  | Analysis, writing, submission |

# 28. Risks and mitigations

| **Risk** | **Impact** | **Mitigation** |
|----|----|----|
| Large v1.0 scope delays launch | High | Strict phase gates; private pilot in week 6; cut nothing silently: if a phase overruns by more than 50%, decide explicitly whether to delay launch |
| Agent log formats change or lack detail | Medium | Real captured fixtures; trailers as fallback; doctor shows exactly what was found; adapters documented in FORMATS.md |
| Equivalent or trivial mutants | Medium | Only killed mutants are verified; compile errors rejected; difficulty classes |
| Slow or flaky test suites | Medium | Related-test selection, timeouts, background prepare, caching by content hash |
| Users find drills annoying | High | 5-minute default, private, never blocks, streaks, clear value in feedback screens |
| Agents answer drills for users | Low for self-mode | Mutants never on disk; lock file; skill refuses; contributor mode framed honestly |
| Privacy concerns | High | Local-only, no telemetry, tests proving it, clear README section |
| Ethics approval delays | Medium | Apply in week 0; tool launch does not depend on it |
| Research results are null | Medium | Pre-registration makes a null result publishable; the tool still has value |
| Copycats after launch | Medium | Ship fast, own the research, build community, keep the metric open and well-specified |

# 29. Success measures

| **Area** | **Measures** |
|----|----|
| Product | Share of started sessions completed; 7-day return rate; number of repositories showing the badge; time from install to first finished drill |
| Quality | Attribution accuracy on labelled fixtures; share of verified drills; crash-free sessions |
| Community | Contributors, merged community PRs, issues answered within 24 hours, forks |
| Research | Study 1 supports H1; Study 2 shows drills beat the active control; preprint citations |
| Attention | Stars, Hacker News front page, mentions. These follow from the rows above and cannot be planned directly. |

# Appendix A. Prompt templates

### A.1 Review subagent

```text
Act as a strict reviewer. Do not edit files.
Review the current diff against:
  - docs/IMPLEMENTATION.md sections <list>
  - the non-negotiable rules in CLAUDE.md
Report, as a numbered list with file:line references:
  1. Any acceptance criterion not proven by a test
  2. Any rule violation (working tree, mutants on disk, network, privacy)
  3. Bugs, missing edge cases, Windows path problems
  4. Non-deterministic output
Say "no findings" only if there are none.
```

### A.2 Verify an outdated fact

```text
Before writing code for <feature>, verify the current <format/API/spec>
from official documentation or a real captured sample. Summarise what you
found, where you found it, and any difference from docs/IMPLEMENTATION.md.
If the spec needs to change, propose the exact edit and wait for approval.
```

### A.3 Fix a failing CI job

```text
CI job <name> fails. Read the full log, reproduce locally (or explain why
it is platform-specific), find the root cause, add a regression test,
fix it, and re-run the whole suite. Do not disable or skip tests.
```

### A.4 Resume after a break

```text
Read CLAUDE.md, PROGRESS.md and git log -20. Summarise where the project
stands, which phase is next, and any open risks. Do not write code yet.
```

# Appendix B. Definition of done (every phase)

1.  Every acceptance criterion is proven by a test or a recorded manual check.

2.  Lint, typecheck and all tests are green on all CI platforms.

3.  No rule in CLAUDE.md is broken (review subagent confirms).

4.  Public functions and CLI flags are documented in docs/.

5.  PROGRESS.md has an entry: built, deferred, risks, facts verified with sources.

6.  One conventional commit for the phase.

# Appendix C. Facts to verify during the build

These were correct to the best of available information in November 2026 but change often. Each is checked in the phase shown, using the prompt in Appendix A.2.

| **Fact** | **Check in phase** |
|----|----|
| Session log locations and formats for all six agent tools | 4, 5 |
| Co-author trailer and bot author formats for each agent tool | 3 |
| Claude Code plugin, hooks and skills format | 12 |
| Supported Node runtime for JavaScript GitHub Actions | 13 |
| Availability and versions of prebuilt WASM grammars for all 7 languages | 0, 1, 2 |
| ts-fsrs API and default parameters | 9 |
| Test runner flags for related tests and structured output per language | 7 |
| VS Code Marketplace and Open VSX publishing requirements | 14 |
| npm provenance setup | 0 |

# Appendix D. Quick command reference

```bash
npx naur-cli init             set up a repository
naur status                   coverage, baseline, hotspots
naur drill                    5-minute session
naur prepare                  pre-build drills
naur report --open            HTML report
naur badge / naur card        share
naur team share | view        opt-in team coverage
naur mark <path> --agent      fix attribution
naur doctor                   diagnose
naur check-pr <n> --post      contributor mode
naur export --research        anonymised study data
```
