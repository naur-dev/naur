<h1 align="center">naur</h1>
<p align="center"><b>Code coverage for human understanding.</b><br>
Your agent writes the code. naur measures how much of it you still understand,
and helps you catch up in 5 minutes a day.</p>

> **Status: in development.** naur is being built in public phases and is not usable yet.
> Follow progress at [naur.run](https://naur.run).

## Development

Requires Node.js 22.18 or newer and pnpm (the version is pinned in `package.json`).

```bash
pnpm install
pnpm -w build
pnpm -w lint && pnpm -w typecheck && pnpm -w test
pnpm naur --version        # run the CLI from source
```

- Specification: [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md)
- Rules for every contribution: [CLAUDE.md](CLAUDE.md), [CONTRIBUTING.md](CONTRIBUTING.md)
- Build log: [PROGRESS.md](PROGRESS.md)

## Research

naur is also a research instrument for studying comprehension debt in agent-written
codebases. Interested in taking part in a study? Write to research@naur.run.

## Security

Please report vulnerabilities privately: see [SECURITY.md](SECURITY.md) or write to
security@naur.run.

## License

[MIT](LICENSE)
