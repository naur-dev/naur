import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cursorLineHash, cursorMurmur3, cursorNormaliseLine } from './cursor-hash.ts';
import { openSqlite, queryRows } from './sqlite.ts';

const fixtures = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'logs', 'cursor');

describe("Cursor's line hashes", () => {
  it('match every agent line of the captured session that Cursor recorded', async () => {
    const db = await openSqlite(join(fixtures, 'ai-code-tracking.db'));
    const stored = new Set(
      queryRows(db, 'select hash from ai_code_hashes').map((r) => String(r.hash)),
    );
    db.close();
    // stats.ts was written entirely by the agent: each non-blank line's hash is stored.
    const lines = readFileSync(join(fixtures, 'repo', 'after', 'src', 'stats.ts'), 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '');
    const matched = lines.filter((line) => stored.has(cursorLineHash('src/stats.ts', line)));
    expect(matched).toEqual(lines);
  });

  it('is MurmurHash3 x86-32 (known test vectors)', () => {
    expect(cursorMurmur3('')).toBe('0');
    expect(cursorMurmur3('', 1)).toBe('514e28b7');
    expect(cursorMurmur3('hello')).toBe('248bfa47');
    expect(cursorMurmur3('The quick brown fox jumps over the lazy dog')).toBe('2e4ff723');
  });

  it('normalises lines the way Cursor does, per language', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the input and output are source text containing a template literal.
    expect(cursorNormaliseLine('  const x = (a) => `${ b }`;', '.ts')).toBe('constx=a=>"${b}"');
    expect(cursorNormaliseLine("x = f'{y}'", 'py')).toBe('x="{y}"');
    expect(cursorNormaliseLine('{ :a => 1, "#{ b }" }', '.rb')).toBe('{a:1"#{b}"}');
    expect(cursorNormaliseLine('  a, b;  ', '.go')).toBe('ab');
  });
});
