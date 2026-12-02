// A config file makes Vite bundle it into node_modules/.vite-temp before the tests run: the
// test proves that write lands in naur's worktree, not in the user's node_modules.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['src/**/*.test.ts'] },
});
