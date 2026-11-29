import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestCommand } from '@naur/core';
import { z } from 'zod';

const PackageJsonSchema = z.looseObject({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

/**
 * Detects vitest or jest from the root package.json (spec section 7). Only the presence of
 * the runner is read; naur builds the command itself and never runs package.json scripts
 * (spec section 13, rule 6). vitest wins when both are present.
 */
export async function detectJsTestCommand(root: string): Promise<TestCommand | null> {
  let raw: string;
  try {
    raw = await readFile(join(root, 'package.json'), 'utf8');
  } catch {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = PackageJsonSchema.safeParse(json);
  if (!parsed.success) return null;
  const deps = { ...parsed.data.dependencies, ...parsed.data.devDependencies };

  if ('vitest' in deps) {
    return {
      runner: 'vitest',
      cwd: root,
      argv: ['vitest', 'run'],
      relatedArgv: (files) => ['vitest', 'related', '--run', ...files],
    };
  }
  if ('jest' in deps) {
    return {
      runner: 'jest',
      cwd: root,
      argv: ['jest'],
      relatedArgv: (files) => ['jest', '--findRelatedTests', ...files],
    };
  }
  return null;
}
