import { access } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestCommand } from '@naur/core';

/** Detects cargo from Cargo.toml (spec section 7). naur builds the command itself. */
export async function detectRustTestCommand(root: string): Promise<TestCommand | null> {
  try {
    await access(join(root, 'Cargo.toml'));
  } catch {
    return null;
  }
  // cargo has no related-test selection, so the full suite runs (spec section 10.1).
  return { runner: 'cargo', cwd: root, argv: ['cargo', 'test'] };
}
