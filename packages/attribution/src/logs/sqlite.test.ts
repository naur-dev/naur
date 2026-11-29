import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  applyWal,
  openSqlite,
  queryRows,
  SqliteReadError,
  tableNames,
  walGeneration,
} from './sqlite.ts';

const fixtures = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'logs', 'sqlite');
const work = mkdtempSync(join(tmpdir(), 'naur-sqlite-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('reading SQLite stores with sql.js', () => {
  it('includes rows that are only committed in the -wal file', async () => {
    const db = await openSqlite(join(fixtures, 'wal.db'));
    try {
      expect(tableNames(db)).toEqual(new Set(['item']));
      expect(queryRows(db, 'select text from item order by id').map((r) => r.text)).toEqual([
        'in the main file',
        'only in the wal, committed',
        'also in the wal, committed',
      ]);
    } finally {
      db.close();
    }
  });

  it('reads the main file alone when there is no WAL, and never changes either file', async () => {
    const copy = join(work, 'main-only.db');
    copyFileSync(join(fixtures, 'wal.db'), copy);
    const db = await openSqlite(copy);
    expect(queryRows(db, 'select count(*) as n from item')[0]?.n).toBe(1);
    db.close();
    const before = [
      readFileSync(join(fixtures, 'wal.db')),
      readFileSync(join(fixtures, 'wal.db-wal')),
    ];
    (await openSqlite(join(fixtures, 'wal.db'))).close();
    expect(readFileSync(join(fixtures, 'wal.db')).equals(before[0] as Buffer)).toBe(true);
    expect(readFileSync(join(fixtures, 'wal.db-wal')).equals(before[1] as Buffer)).toBe(true);
  });

  /** Rows of `item` after applying a (possibly altered) WAL to a fixture's main file. */
  async function rowsWith(name: string, alter: (wal: Uint8Array) => Uint8Array = (w) => w) {
    const dir = mkdtempSync(join(work, `${name}-`));
    copyFileSync(join(fixtures, `${name}.db`), join(dir, 'x.db'));
    writeFileSync(
      join(dir, 'x.db-wal'),
      alter(new Uint8Array(readFileSync(join(fixtures, `${name}.db-wal`)))),
    );
    const db = await openSqlite(join(dir, 'x.db'));
    try {
      return queryRows(db, 'select text from item order by id').map((r) => r.text);
    } finally {
      db.close();
    }
  }

  // Each expectation is what real SQLite returns for the same files (make_wal_fixtures.py).
  it('drops pages past a commit that shrinks the database (VACUUM)', async () => {
    expect(await rowsWith('wal-shrink')).toEqual(['kept', 'added after the shrink']);
  });

  it('reads WALs with the largest page size (65536)', async () => {
    expect(await rowsWith('wal-64k')).toEqual(['64k page, main file', '64k page, only in the wal']);
  });

  it('stops at a frame with a bad checksum or stale salts, and at a torn last frame', async () => {
    const lastFrame = (wal: Uint8Array) => wal.length - (24 + 4096);
    // Corrupt the last frame's page: its commit (the third row) is not applied.
    expect(
      await rowsWith('wal', (wal) => {
        const copy = new Uint8Array(wal);
        copy[lastFrame(wal) + 24 + 100] = (copy[lastFrame(wal) + 24 + 100] ?? 0) ^ 0xff;
        return copy;
      }),
    ).toEqual(['in the main file', 'only in the wal, committed']);
    // A last frame from an older WAL generation (other salts) is ignored the same way.
    expect(
      await rowsWith('wal', (wal) => {
        const copy = new Uint8Array(wal);
        copy[lastFrame(wal) + 8] = (copy[lastFrame(wal) + 8] ?? 0) ^ 0xff;
        return copy;
      }),
    ).toEqual(['in the main file', 'only in the wal, committed']);
    // A last frame cut short (still being written) is ignored.
    expect(await rowsWith('wal', (wal) => wal.subarray(0, wal.length - 100))).toEqual([
      'in the main file',
      'only in the wal, committed',
    ]);
  });

  it('ignores files that are not a valid WAL', () => {
    const db = new Uint8Array(readFileSync(join(fixtures, 'wal.db')));
    const wal = new Uint8Array(readFileSync(join(fixtures, 'wal.db-wal')));
    expect(applyWal(db, new Uint8Array(10))).toBe(db);
    expect(applyWal(db, new Uint8Array(4096))).toBe(db);
    const badHeader = new Uint8Array(wal);
    badHeader[25] = (badHeader[25] ?? 0) ^ 0xff; // header checksum no longer matches
    expect(applyWal(db, badHeader)).toBe(db);
    const badPageSize = new Uint8Array(wal);
    badPageSize[10] = 0x0f; // 0x0f00 + ... is not a power of two
    expect(applyWal(db, badPageSize)).toBe(db);
    expect(walGeneration(wal)).toMatch(/^\d+:\d+:\d+$/);
    expect(walGeneration(new Uint8Array(3))).toBeUndefined();
  });

  it('throws SqliteReadError for missing or non-SQLite files', async () => {
    await expect(openSqlite(join(work, 'missing.db'))).rejects.toBeInstanceOf(SqliteReadError);
    const junk = join(work, 'junk.db');
    writeFileSync(junk, 'this is not a database at all, just text that is long enough');
    await expect(openSqlite(junk)).rejects.toBeInstanceOf(SqliteReadError);
    expect(statSync(junk).size).toBeGreaterThan(0);
  });
});
