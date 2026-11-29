# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report privately in either of these ways:

- GitHub: the repository's **Security** tab → **Report a vulnerability**
- Email: **security@naur.run**

Please include the naur version, your operating system, steps to reproduce, and the impact
you expect. You will get an acknowledgement within 3 working days and a status update at
least every 7 days until the issue is resolved.

## What counts as a security issue

naur makes strong promises (see the "Privacy and security rules" in the specification).
Breaking any of them is a security issue, including:

- naur sends any data over the network while the AI layer is disabled, other than
  when you run an explicit publishing command (`naur check-pr --post`, the GitHub Action)
- naur modifies files in your working tree other than `.naur/`, or `.gitignore` and
  `AGENTS.md` during `naur init` after you confirm
- mutated ("planted bug") source code is left on disk after verification
- personal learning data is written into the repository
- a research export contains code, file names, paths or e-mail addresses
- naur executes a command taken from repository content or agent logs

## Supported versions

Security fixes are released for the latest minor version.
