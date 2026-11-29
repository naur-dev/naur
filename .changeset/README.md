# Changesets

Every pull request that changes a published package adds a changeset:

```bash
pnpm changeset
```

All packages (`naur` and `@naur/*`) are versioned together (spec section 23) and
release as 1.0.0 at launch.
