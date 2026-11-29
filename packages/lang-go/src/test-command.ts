import { access } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { type TestCommand, toPosixPath } from '@naur/core';

/** `./pkg/...` patterns for the packages that contain the given repo-relative files. */
export function goPackagePatterns(files: readonly string[]): string[] {
  const dirs = new Set(files.map((f) => posix.dirname(toPosixPath(f))));
  return [...dirs].sort().map((d) => (d === '.' ? './...' : `./${d}/...`));
}

/** Detects `go test` from go.mod (spec section 7). naur builds the command itself. */
export async function detectGoTestCommand(root: string): Promise<TestCommand | null> {
  try {
    await access(join(root, 'go.mod'));
  } catch {
    return null;
  }
  return {
    runner: 'go',
    cwd: root,
    argv: ['go', 'test', '-json', './...'],
    relatedArgv: (files) => ['go', 'test', '-json', ...goPackagePatterns(files)],
  };
}
