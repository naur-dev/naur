import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Resolve workspace packages to their TypeScript sources (the "source" export condition),
// so tests never run against stale dist/ builds. The rest are Vite's server defaults.
const conditions = ['source', 'module', 'node', 'development|production'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    // Tests run git; the developer's own git config (signing, ignore-revs, colours, hooks)
    // must not change results. Repositories under test set what they need locally.
    env: {
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(tmpdir(), 'naur-tests-no-global-gitconfig'),
    },
    include: [
      'packages/*/src/**/*.test.ts',
      'integrations/*/src/**/*.test.ts',
      'tests/**/*.test.ts',
    ],
    // tests/mutation runs real toolchains and is slow: pnpm -w test:mutation.
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**', 'tests/mutation/**'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'integrations/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/bin/**'],
      reporter: ['text-summary', 'html'],
      // Spec section 21.3: at least 85% lines for core, attribution and drills, 70% elsewhere.
      // Enforced per package once each package has real code (from Phase 1 on).
      thresholds: { lines: 70 },
    },
  },
});
