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
