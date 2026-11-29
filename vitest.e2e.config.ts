import { defineConfig } from 'vitest/config';

// End-to-end tests run against the built and packed CLI (spec section 21.1).
export default defineConfig({
  test: {
    include: ['packages/*/e2e/**/*.test.ts'],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
