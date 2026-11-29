import { defineConfig } from 'vitest/config';

// Resolve workspace packages to their TypeScript sources (the "source" export condition),
// so tests never run against stale dist/ builds. The rest are Vite's server defaults.
const conditions = ['source', 'module', 'node', 'development|production'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'integrations/*/src/**/*.test.ts',
      'tests/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'],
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
