# Captured test-runner output

Real output of each test runner on the `fixtures/mutation/<lang>/` projects. The golden tests
for the result parsers in `packages/drills/src/runner/results.ts` use these files.

- `*-pass.*` comes from the unchanged fixture.
- `*-fail.*` comes from the same fixture with one planted bug: `sum + price` became
  `sum - price`, so the "adds prices" test fails and the others pass.

| File | Command |
|---|---|
| `vitest-*.xml` | vitest 5.1.2, `--reporter=junit` |
| `pytest-*.xml` | pytest 9.0.3, `--junitxml` |
| `surefire-*.xml` | Maven 3.9.16, surefire 3.5.2, JUnit 5.11.4 |
| `go-*.jsonl` | go 1.27.4, `go test -json` |
| `cargo-*.txt` | cargo 1.100.1, `cargo test` |
| `dotnet-*.trx` | .NET 9.0.321, xunit 2.9.2, `dotnet test --logger trx` |

Captured on 2 December 2026, then scrubbed:
- surefire's `<properties>` block (system properties) was removed;
- user names, the computer name and local paths were replaced with `user`, `HOST` and
  `/work`;
- the local time-zone offset was replaced with `+00:00`.

Everything else is unchanged. The cargo files show cargo 1.100's build-folder layout
(`target\debug\build\<package>/<hash>\out\...`), as cargo printed it.
