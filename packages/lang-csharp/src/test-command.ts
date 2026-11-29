import { readdir } from 'node:fs/promises';
import type { TestCommand } from '@naur/core';

/** Detects `dotnet test` from a .sln or .csproj file in the root (spec section 7). */
export async function detectCsharpTestCommand(root: string): Promise<TestCommand | null> {
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return null;
  }
  if (!entries.some((f) => /\.(sln|slnx|csproj)$/i.test(f))) return null;
  return { runner: 'dotnet', cwd: root, argv: ['dotnet', 'test', '--logger', 'trx'] };
}
