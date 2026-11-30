// Read-only SQLite access for agent stores (Cursor, OpenCode, Copilot CLI), through sql.js
// (SQLite compiled to WebAssembly: no native module, CLAUDE.md rule 7).
//
// The file is read into memory and never opened for writing, so the agent's database is never
// changed or locked (rule 6). Agents keep their databases in WAL mode: recent rows are often
// only in the "-wal" file next to it. sql.js cannot read a WAL file, so its committed frames are
// applied to the in-memory copy here (the same thing SQLite does when it opens the database).
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { Database, SqlJsStatic } from 'sql.js';

let engine: Promise<SqlJsStatic> | undefined;

/** Loads sql.js once (its WebAssembly binary ships in the sql.js package). */
function sqlJs(): Promise<SqlJsStatic> {
  if (!engine) {
    const require = createRequire(import.meta.url);
    const init = require('sql.js') as (config: {
      locateFile: (file: string) => string;
    }) => Promise<SqlJsStatic>;
    const dist = require.resolve('sql.js/dist/sql-wasm.wasm');
    engine = init({ locateFile: () => dist });
  }
  return engine;
}

/** Thrown when a file is not a SQLite database sql.js can open. */
export class SqliteReadError extends Error {
  override readonly name = 'SqliteReadError';
  readonly file: string;
  constructor(file: string, cause: unknown) {
    super(
      `Could not read the SQLite database ${file}: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
    this.file = file;
  }
}

const WAL_HEADER = 32;
const FRAME_HEADER = 24;

/**
 * SQLite's WAL checksum: pairs of 32-bit words (big- or little-endian, as the WAL header's magic
 * says) added into two running sums. `s` carries the sums from the previous frame.
 */
function walChecksum(
  data: DataView,
  start: number,
  length: number,
  bigEndian: boolean,
  s: [number, number],
): [number, number] {
  let [s0, s1] = s;
  for (let i = start; i < start + length; i += 8) {
    s0 = (s0 + data.getUint32(i, !bigEndian) + s1) >>> 0;
    s1 = (s1 + data.getUint32(i + 4, !bigEndian) + s0) >>> 0;
  }
  return [s0, s1];
}

/** The WAL header fields that identify one WAL generation (to detect a restart between reads). */
export function walGeneration(wal: Uint8Array): string | undefined {
  if (wal.length < WAL_HEADER) return undefined;
  const header = new DataView(wal.buffer, wal.byteOffset, wal.byteLength);
  return [12, 16, 20].map((offset) => header.getUint32(offset)).join(':');
}

/**
 * Applies the committed frames of a SQLite WAL file to a copy of the main database file, the way
 * SQLite does when it opens the database:
 * - the header and every frame must pass the cumulative checksum, and frames must carry the
 *   header's salts; reading stops at the first frame that does not (a torn write, or frames left
 *   from an older WAL generation);
 * - frames after the last commit (a transaction still being written) are ignored;
 * - each commit sets the database size, so pages past it (after a VACUUM) are dropped.
 */
export function applyWal(database: Uint8Array, wal: Uint8Array): Uint8Array {
  if (wal.length < WAL_HEADER) return database;
  const header = new DataView(wal.buffer, wal.byteOffset, wal.byteLength);
  const magic = header.getUint32(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return database;
  const bigEndian = magic === 0x377f0683;
  const pageSize = header.getUint32(8);
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) return database;
  let sums = walChecksum(header, 0, 24, bigEndian, [0, 0]);
  if (sums[0] !== header.getUint32(24) || sums[1] !== header.getUint32(28)) return database;
  const salt1 = header.getUint32(16);
  const salt2 = header.getUint32(20);

  let pending = new Map<number, Uint8Array>();
  const committed = new Map<number, Uint8Array>();
  let committedSize = 0;
  for (
    let offset = WAL_HEADER;
    offset + FRAME_HEADER + pageSize <= wal.length;
    offset += FRAME_HEADER + pageSize
  ) {
    if (header.getUint32(offset + 8) !== salt1 || header.getUint32(offset + 12) !== salt2) break;
    sums = walChecksum(header, offset, 8, bigEndian, sums);
    sums = walChecksum(header, offset + FRAME_HEADER, pageSize, bigEndian, sums);
    if (sums[0] !== header.getUint32(offset + 16) || sums[1] !== header.getUint32(offset + 20))
      break;
    const page = header.getUint32(offset);
    const sizeAfterCommit = header.getUint32(offset + 4);
    pending.set(page, wal.subarray(offset + FRAME_HEADER, offset + FRAME_HEADER + pageSize));
    if (sizeAfterCommit > 0) {
      for (const [n, data] of pending) committed.set(n, data);
      for (const n of [...committed.keys()]) if (n > sizeAfterCommit) committed.delete(n);
      committedSize = sizeAfterCommit;
      pending = new Map();
    }
  }
  if (committedSize === 0) return database;

  const result = new Uint8Array(committedSize * pageSize);
  result.set(database.subarray(0, Math.min(database.length, result.length)));
  for (const [n, data] of committed) result.set(data, (n - 1) * pageSize);
  // Mark the copy as a rollback-journal database (format bytes 18 and 19), so sql.js opens it
  // without looking for a WAL file of its own.
  if (result.length > 19) {
    result[18] = 1;
    result[19] = 1;
  }
  return result;
}

/** A file's bytes, or undefined when it does not exist. Other read errors are thrown. */
async function readOptional(path: string, database: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new SqliteReadError(database, error);
  }
}

/** Opens a SQLite file read-only, in memory, with its WAL applied. Close it when done. */
export async function openSqlite(file: string): Promise<Database> {
  // The WAL is read before the main file, and checked again after: if SQLite checkpointed and
  // restarted the WAL in between, the two do not belong together, so they are read again.
  let bytes: Uint8Array | undefined;
  for (let attempt = 0; attempt < 3 && bytes === undefined; attempt++) {
    const wal = await readOptional(`${file}-wal`, file);
    let main: Uint8Array;
    try {
      main = new Uint8Array(await readFile(file));
    } catch (error) {
      throw new SqliteReadError(file, error);
    }
    if (!wal) {
      bytes = main;
      break;
    }
    const after = await readOptional(`${file}-wal`, file);
    if (after && walGeneration(after) === walGeneration(wal) && after.length >= wal.length) {
      try {
        bytes = applyWal(main, wal);
      } catch (error) {
        throw new SqliteReadError(file, error);
      }
    }
  }
  if (bytes === undefined) {
    throw new SqliteReadError(
      file,
      new Error('the database changed while it was being read; try again'),
    );
  }
  if (bytes.length > 19 && bytes[18] === 2) {
    bytes = new Uint8Array(bytes);
    bytes[18] = 1;
    bytes[19] = 1;
  }
  try {
    const SQL = await sqlJs();
    const db = new SQL.Database(bytes);
    db.exec('select count(*) from sqlite_master'); // fails here for files that are not SQLite
    return db;
  } catch (error) {
    throw new SqliteReadError(file, error);
  }
}

/** A new, empty in-memory database (for building fixtures and tests). */
export async function newSqliteDatabase(): Promise<Database> {
  const SQL = await sqlJs();
  return new SQL.Database();
}

/** Rows of a query as plain objects. Unknown tables or columns give an error from SQLite. */
export function queryRows(
  db: Database,
  sql: string,
  params: (string | number)[] = [],
): Record<string, unknown>[] {
  const statement = db.prepare(sql);
  try {
    statement.bind(params);
    const rows: Record<string, unknown>[] = [];
    while (statement.step()) rows.push(statement.getAsObject() as Record<string, unknown>);
    return rows;
  } finally {
    statement.free();
  }
}

/** Names of the tables in a database. */
export function tableNames(db: Database): Set<string> {
  return new Set(
    queryRows(db, "select name from sqlite_master where type = 'table'").map((r) => String(r.name)),
  );
}
