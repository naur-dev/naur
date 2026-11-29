// Writes the golden fixtures from make-fixtures.ts to fixtures/regions/<lang>/.
// Usage: pnpm fixtures:update
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildFixtures } from './make-fixtures.ts';

const out = resolve(import.meta.dirname, 'regions');
rmSync(out, { recursive: true, force: true });
const files = buildFixtures();
for (const file of files) {
  const dir = join(out, file.lang);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file.path), file.source);
  writeFileSync(
    join(dir, `${file.path}.expected.json`),
    `${JSON.stringify(file.expected, null, 2)}\n`,
  );
}
console.log(`wrote ${files.length} fixture files to ${out}`);
