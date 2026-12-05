<p align="center">
  <img src="docs/assets/banner.svg" alt="naur: code coverage for human understanding. Your agent writes the code. naur shows how much of it you still understand, and helps you catch up in five minutes a day." width="100%">
</p>

<p align="center">
  <a href="https://github.com/naur-dev/naur/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/naur-dev/naur/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-818CF8"></a>
  <img alt="Node 22.18 or newer" src="https://img.shields.io/badge/node-%E2%89%A522.18-22D3EE">
  <a href=".naur/badge.json"><img alt="agent-written: share of naur written by AI agents, measured by naur itself" src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fnaur-dev%2Fnaur%2Fmain%2F.naur%2Fbadge.json"></a>
  <img alt="7 languages" src="https://img.shields.io/badge/languages-7-C084FC">
  <img alt="Local-first: no account, no telemetry" src="https://img.shields.io/badge/local--first-no%20telemetry-4ADE80">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#the-drills">The drills</a> ·
  <a href="#private-by-design">Privacy</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="#roadmap">Roadmap</a>
</p>

---

**naur** is an open-source command-line tool that measures how much of an AI-written codebase
you still understand. It works like code coverage, but for people instead of tests:

1. It finds the code your coding agents wrote (Claude Code, Codex, Cursor, Copilot CLI and
   others).
2. It scores how well you know each function.
3. It brings that score up with short, objective drills: spot a real bug, trace a call, predict
   an output.

Five minutes a day, on your own code, on your own machine.

> [!NOTE]
> **naur is in active development.** The measurement, the drills and the terminal UI work today
> from source. The npm release (`npx naur-cli`) is coming; see the [roadmap](#roadmap).
> ⭐ **Star the repository** to follow along, and watch releases to hear when it ships.

## Why naur?

Coding agents now write a large share of the code people commit. Shipping is faster, but
something quietly goes missing: **the understanding of how the code works.**

In 1985 Peter Naur argued, in his essay
[*Programming as Theory Building*](https://pages.cs.wisc.edu/~remzi/Naur.pdf), that a program is
not its source code. It is the theory of the program in the developers' heads. When an agent
writes the code, that theory can be lost without anyone noticing, until the day something breaks
and nobody can say why.

That gap has a name: **comprehension debt**. Teams talk about it, but nobody measures it.
naur makes it a number you can track, like test coverage, and gives you a way to pay it down.

## See it in action

<p align="center"><sub><i>Screens from a sample session: the real naur interface with an example repository.</i></sub></p>

<p align="center">
  <img src="docs/assets/demo-drill.svg" alt="naur drill, spot the bug: the code of applyDiscount with the cursor on line 19, which has a planted bug." width="720">
</p>

<p align="center">
  <img src="docs/assets/demo-feedback.svg" alt="Feedback: right, the bug is on line 19. It was subtotal - off, now subtotal + off, caught by a real test. Next review in 3 days." width="720">
</p>

<p align="center">
  <img src="docs/assets/demo-end.svg" alt="End of session: coverage up from 44.0% to 47.2% today, a 6-day streak, 4 right and 1 wrong." width="720">
</p>

## Quick start

> **Today: run it from source.** You need [Node.js 22.18+](https://nodejs.org) and git.

```bash
git clone https://github.com/naur-dev/naur.git
cd naur
npx pnpm@12.23.0 install
npx pnpm@12.23.0 -w build
```

Then, inside **any git repository** you work on (replace the path with where you cloned naur):

```bash
node /path/to/naur/packages/cli/dist/bin/naur.mjs init       # set up .naur/ (asks first)
node /path/to/naur/packages/cli/dist/bin/naur.mjs status     # your understanding coverage
node /path/to/naur/packages/cli/dist/bin/naur.mjs prepare    # verify drills with your tests
node /path/to/naur/packages/cli/dist/bin/naur.mjs drill      # a 5-minute session
```

**Soon, from npm** (the command is `naur`; the package is `naur-cli`):

```bash
npx naur-cli init
naur status
naur drill
naur report --open     # treemap, hotspots and history in your browser
naur card              # a card to share your progress
naur badge             # a README badge (shields.io)
```

## How it works

```text
 your repo ──▶ 1. who wrote it? ──▶ 2. what matters? ──▶ 3. what do you know? ──▶ 4. drill
              git trailers +        risk weight per       recall per function     5 minutes,
              agent session logs    function              (spaced repetition)     scored by facts
```

1. **Finds agent-written code.** naur reads commit trailers (`Co-Authored-By: Claude`, and the
   like) and the local session logs of your coding agents, and labels every function as agent-,
   human- or mixed-written, with a confidence level.
2. **Weights it by risk.** Big, often-changed, widely-called, untested functions count more than
   small helpers.
3. **Models what you remember.** Each function you've drilled gets a memory card scheduled with
   [FSRS](https://github.com/open-spaced-repetition/ts-fsrs), the spaced-repetition algorithm
   behind modern flashcard apps. Your recall fades over time, and drops further when the code
   changes.
4. **Drills you where it matters.** Due reviews come first, then the riskiest new agent-written
   code.

**Understanding coverage** is the weighted share of agent-written code you currently understand:

```text
coverage = Σ weight × agent share × recall  /  Σ weight × agent share
```

## The drills

Every objective drill is scored by facts, never by an AI's opinion.

| Drill | What you do | How it's checked |
|---|---|---|
| 🐞 **Spot the bug** | One line of a function has a small planted bug: find it. | The bug is a real mutation that **your own tests catch**, run in a temporary copy of the repository. |
| 🧭 **Call path** | "Which of these functions can call X?" or "What does X call first when Y is true?" | naur's call graph, built from the code in 7 languages. |
| 🔮 **Predict the output** | "What does `clamp(15, 0, 10)` return?" | The value your test asserts. The wrong answers come from what the code really returned when a bug was planted. |
| 💬 **Explain it** *(optional, coming)* | Explain a function in your own words. | Only with the AI layer, which is off by default. |

**Rating**: wrong, Hard, Good or Easy, from your answer, your time and whether you used a hint.
That rating schedules the next review.

## Features

| | |
|---|---|
| 📊 **Understanding coverage** | One number for how much agent-written code you understand, with a weekly change, hotspots and a human baseline. |
| 🤖 **Agent attribution** | Git trailers, plus session logs from Claude Code, Codex, Cursor, Copilot CLI and OpenCode. |
| 🌍 **7 languages** | TypeScript, JavaScript, Python, Rust, Go, Java and C#, parsed with tree-sitter (WebAssembly, no native build). |
| 🧪 **Bugs verified by your tests** | vitest, jest, pytest, go test, cargo, Maven, Gradle and dotnet, run offline in a temporary worktree. Your files are never touched. |
| 🧠 **Spaced repetition** | FSRS scheduling; recall fades over time and when code changes. |
| ⌨️ **A friendly terminal UI** | Syntax highlighting, keyboard-driven, fits 80 columns; `--plain` for screen readers and `--no-color`. |
| 🤝 **Works with the AI you already have** | Optional: explain drills, hints and `naur explain` through Claude Code, Codex, Gemini CLI, Copilot CLI, OpenCode, Ollama or an API key. Off by default. AI agents can use naur too, with `naur mcp`. |
| 📈 **Share it** | A self-contained HTML report, a README badge, a 1200×630 card for social media, and opt-in team coverage. |
| 🔒 **Local-first** | No account, no server, no telemetry. |

## Private by design

- **Your code never leaves your machine.** naur makes no network requests (the only exceptions
  are the optional AI layer, off by default, and commands you run to publish something).
- **No account and no telemetry. Ever.**
- **Your learning data lives outside the repository**, in your OS data folder. Nothing personal
  gets committed.
- **Your working tree is never modified.** Bugs are planted only in a temporary git worktree,
  which is always removed, and planted code is never stored.
- **Agent logs are read, never written.**

## How naur compares

| | Test coverage | Code review | Mutation testing | **naur** |
|---|---|---|---|---|
| Measures | Whether tests run the code | One change at a time | Whether tests catch bugs | **Whether *you* understand the code** |
| Scope | Whole repository | A pull request | Whole repository | **Whole repository, per person** |
| Tracks change over time | ✓ | ✗ | ✓ | **✓ (recall fades, drills restore it)** |
| Builds your skill | ✗ | A little | ✗ | **✓ (spaced practice)** |

## FAQ

<details>
<summary><b>What is comprehension debt?</b></summary>

Comprehension debt is the growing gap between the code in a repository and the understanding of
that code in the heads of the people responsible for it. It builds up fastest when AI coding
agents write code that people merge without studying closely. naur measures it as
*understanding coverage* and helps you reduce it.
</details>

<details>
<summary><b>Does naur send my code to an AI or a server?</b></summary>

No. naur works fully offline. The optional AI layer (for the "explain it" drill) is off by
default and needs an explicit opt-in before any code could leave your machine.
</details>

<details>
<summary><b>Will it slow down my commits or block merges?</b></summary>

No. naur never blocks a commit, a push or a merge. You drill when you choose to.
</details>

<details>
<summary><b>Which coding agents does it recognise?</b></summary>

Any agent that writes a commit trailer such as `Co-Authored-By: Claude …`, plus the local session
logs of Claude Code, OpenAI Codex, Cursor, GitHub Copilot CLI and OpenCode. Gemini CLI support is
planned. You can also mark code by hand.
</details>

<details>
<summary><b>How accurate are the numbers?</b></summary>

- **Drills are exact.** Each planted bug is verified by your tests, and each predict-output
  answer is a value your test asserts.
- **The call graph has no wrong edges** on hand-labelled fixtures in all 7 languages.
- **Attribution shows its confidence** for every function.
- **Recall is a model.** It is FSRS with default parameters, so treat coverage like test
  coverage: a strong signal, not a verdict.
</details>

<details>
<summary><b>Do I need tests?</b></summary>

Tests make spot-the-bug drills *verified*. Untested functions still get drills, clearly marked
as not verified, and "predict the output" needs a test that asserts a value.
</details>

<details>
<summary><b>Why the name?</b></summary>

After Peter Naur (1928–2016), Turing Award winner, whose essay *Programming as Theory Building*
argues that the real program lives in its developers' minds.
</details>

## Roadmap

- [x] Parse functions in 7 languages; git and agent-log attribution
- [x] Risk weights, understanding coverage, `naur status` and `naur doctor`
- [x] Mutation engine and spot-the-bug drills verified by your tests (`naur prepare`)
- [x] Call graph, call-path and predict-output drills
- [x] FSRS scheduling and the `naur drill` terminal UI
- [x] Optional AI layer, the "explain it" drill and an MCP server for agents
- [x] HTML report, README badge, shareable card and team view
- [ ] Claude Code plugin and AGENTS.md snippet
- [ ] GitHub Action for pull requests
- [ ] VS Code extension
- [ ] npm release, docs site and research kit

The full specification is in [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md), and the build log
in [PROGRESS.md](PROGRESS.md).

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); every change follows the
rules in [CLAUDE.md](CLAUDE.md).

```bash
npx pnpm@12.23.0 install
npx pnpm@12.23.0 -w lint && npx pnpm@12.23.0 -w typecheck && npx pnpm@12.23.0 -w test
```

## Research

naur is also a research instrument for studying comprehension debt in agent-written codebases.
If you'd like to take part in a study, write to research@naur.run. To cite naur, use the
**"Cite this repository"** button (from [CITATION.cff](CITATION.cff)).

## Creator

naur is created by **Lakindu Nawanearachchi**.

## Security and license

Please report vulnerabilities privately: see [SECURITY.md](SECURITY.md).
naur is released under the [MIT License](LICENSE).

<p align="center"><sub>If naur helps you keep up with your agents, a ⭐ helps other developers find it.</sub></p>
