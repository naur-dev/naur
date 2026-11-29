import { access } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestCommand } from '@naur/core';

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

const GRADLE_FILES = ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'];

/**
 * Detects Maven (pom.xml) or Gradle (build.gradle[.kts], settings.gradle[.kts]) in the root
 * (spec section 7). Maven wins when both are present. naur builds the command itself.
 */
export async function detectJavaTestCommand(root: string): Promise<TestCommand | null> {
  if (await exists(join(root, 'pom.xml'))) {
    return { runner: 'maven', cwd: root, argv: ['mvn', '-q', 'test'] };
  }
  for (const file of GRADLE_FILES) {
    if (await exists(join(root, file)))
      return { runner: 'gradle', cwd: root, argv: ['gradle', 'test'] };
  }
  return null;
}
