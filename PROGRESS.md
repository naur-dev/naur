# Progress

One entry per build phase (spec section 22, Appendix B). Newest first.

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
