import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestCommand } from '@naur/core';
import { parse as parseToml } from 'smol-toml';
import { z } from 'zod';

const PyprojectSchema = z.looseObject({
  tool: z.looseObject({ pytest: z.unknown().optional() }).optional(),
});

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** True if pyproject.toml has a [tool.pytest...] table. Invalid TOML counts as "no". */
function pyprojectUsesPytest(text: string): boolean {
  try {
    const parsed = PyprojectSchema.safeParse(parseToml(text));
    return parsed.success && parsed.data.tool?.pytest !== undefined;
  } catch {
    return false;
  }
}

/**
 * Detects pytest from pytest.ini, pyproject.toml ([tool.pytest...]) or setup.cfg
 * ([tool:pytest]) in the root (spec section 7). Only the configuration's presence is read;
 * naur builds the command itself (spec section 13, rule 6).
 */
export async function detectPythonTestCommand(root: string): Promise<TestCommand | null> {
  const pytestIni = await readText(join(root, 'pytest.ini'));
  const pyproject = await readText(join(root, 'pyproject.toml'));
  const setupCfg = await readText(join(root, 'setup.cfg'));

  const usesPytest =
    pytestIni !== undefined ||
    (pyproject !== undefined && pyprojectUsesPytest(pyproject)) ||
    (setupCfg !== undefined && /^\s*\[tool:pytest\]\s*$/m.test(setupCfg));
  if (!usesPytest) return null;

  // pytest has no built-in related-test selection, so the full suite runs (spec section 10.1).
  return { runner: 'pytest', cwd: root, argv: ['python', '-m', 'pytest'] };
}
