# Progress

One entry per build phase (spec section 22, Appendix B). Newest first.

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
| `pnpm -w build && npm pack` in packages/cli, then `npx ./naur-*.tgz --version` prints the version on all CI runners | Passes locally on Windows (Node 26). Proven on CI by the `npx the packed tarball` step on all 6 jobs. **Pending the first pull request to main.** |
| CI is green on all 6 matrix jobs | **Pending.** The full matrix runs on the pull request from `phase/00-repo-tooling-ci` to `main`. |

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
- [ ] npm: publish the `naur` placeholder (the name was free on 29 Nov 2026)
- [ ] npm organisation `naur` (reserves the `@naur/*` scope)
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
