# Contributing to naur

Thank you for helping. naur is built in public phases; the full specification lives in
`docs/IMPLEMENTATION.md` in the main repository.

## Good ways to start

- **Add a trailer or bot pattern** for a coding agent in `packages/attribution/data/agents.json`.
- **Add a mutation operator** for a language (spec section 10.1).
- **Improve a language query** in `packages/lang-*/queries/`.
- Issues labelled `good first issue` are scoped to one afternoon.

## Before you open a pull request

1. Read `CLAUDE.md`. Its rules apply to every contribution, human or agent.
2. Run `pnpm -w lint && pnpm -w typecheck && pnpm -w test`. All must pass.
3. Add tests that prove your change. Parsers and reports need golden tests.
4. Use a conventional commit title, for example `feat(lang-go): add err-check mutator`.

## Using AI coding agents

Welcome, with two requests:

- Say so in the pull request description.
- Make sure **you** can explain every line. A maintainer may ask you to run
  `npx naur-cli check-pr <number>` on your own pull request. It is a comprehension check,
  not a gate, and it never blocks a merge.

## Code of conduct

Everyone taking part is expected to follow our [Code of Conduct](CODE_OF_CONDUCT.md).
