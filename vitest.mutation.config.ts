import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Phase 7 acceptance: naur prepare on fixture projects in all seven languages, with their real
// test runners (spec section 22). Slow (it builds Rust, Java and .NET projects), so it runs on
// its own: `pnpm -w test:mutation`, and in the mutation-fixtures CI job.
const conditions = ['source', 'module', 'node', 'development|production'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ['tests/mutation/**/*.test.ts'],
    env: {
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(tmpdir(), 'naur-tests-no-global-gitconfig'),
    },
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
});
