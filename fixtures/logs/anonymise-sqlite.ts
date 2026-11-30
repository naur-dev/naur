// Turns a real agent SQLite store into a committed, anonymised fixture database (Phase 5).
//
//   node fixtures/logs/anonymise-sqlite.ts <agent> <capture-repo-root> <out.db> <store.db>
//
// The store is read with naur's own read-only reader (WAL included). Only the tables an adapter
// reads are copied, with their original CREATE statements, and only rows that belong to the
// capture repository. Each column is scrubbed: JSON columns by the same key allow-list as JSONL
// logs (scrub.ts), path columns rewritten to "__REPO__", ID columns replaced by fake IDs, other
// text columns kept only when on the table's allow-list. The output is checked for personal
// markers before it is written.
import { writeFileSync } from 'node:fs';
import { newSqliteDatabase, openSqlite, queryRows } from '@naur/attribution';
import { AnonymiseError, createScrubber } from './scrub.ts';

interface TableRule {
  /** Rows to keep (a WHERE clause over the source table; :ids is replaced, see below). */
  where?: (kept: Map<string, Set<string>>) => string;
  /** Columns whose text is kept as is (after path rewriting). */
  keep: string[];
  /** Columns holding JSON, scrubbed key by key. */
  json?: string[];
  /** Columns holding IDs, replaced by stable fake IDs. */
  ids?: string[];
  /** Column whose values are remembered (for later tables' WHERE clauses). */
  remember?: string;
}

const quote = (values: Set<string> | undefined) =>
  `(${[...(values ?? [])].map((v) => `'${v.replaceAll("'", "''")}'`).join(',') || "''"})`;

/** Per agent: tables in copy order, each with its row filter and column rules. */
const RULES: Record<string, Record<string, TableRule>> = {
  opencode: {
    session: {
      where: () => '1 = 1', // filtered by directory below
      keep: ['directory', 'path', 'slug', 'version'],
      ids: ['id', 'project_id', 'workspace_id', 'parent_id'],
      remember: 'id',
    },
    project: {
      where: (kept) => `id in ${quote(kept.get('session.project_id'))}`,
      keep: ['worktree', 'vcs'],
      ids: ['id'],
    },
    message: {
      where: (kept) => `session_id in ${quote(kept.get('session.id'))}`,
      keep: [],
      json: ['data'],
      ids: ['id', 'session_id'],
    },
    part: {
      where: (kept) => `session_id in ${quote(kept.get('session.id'))}`,
      keep: [],
      json: ['data'],
      ids: ['id', 'message_id', 'session_id'],
    },
  },
  cursor: {
    ai_code_hashes: {
      where: () => '1 = 1', // filtered by fileName below
      keep: ['hash', 'source', 'fileExtension', 'fileName', 'model'],
      ids: ['requestId', 'conversationId'],
      remember: 'conversationId',
    },
    tracked_file_content: {
      where: (kept) => `conversationId in ${quote(kept.get('ai_code_hashes.conversationId'))}`,
      keep: ['gitPath', 'content', 'model', 'fileExtension'],
      ids: ['conversationId'],
    },
    ai_deleted_files: { where: () => '0 = 1', keep: [] },
    conversation_summaries: { where: () => '0 = 1', keep: [] },
    scored_commits: { where: () => '0 = 1', keep: [] },
    tracking_state: { keep: ['key', 'value'] },
  },
};

/** Which column of a table must point into the capture repository for a row to be kept. */
const PATH_FILTER: Record<string, string> = {
  'opencode.session': 'directory',
  'cursor.ai_code_hashes': 'fileName',
};

const [agent, root, out, store] = process.argv.slice(2);
if (!agent || !root || !out || !store || !RULES[agent]) {
  throw new AnonymiseError(
    `usage: anonymise-sqlite.ts <${Object.keys(RULES).join('|')}> <capture-repo-root> <out.db> <store.db>`,
  );
}
const { rewrite, scrub, inRoot, check } = createScrubber(agent, root);

const source = await openSqlite(store);
const target = await newSqliteDatabase();

const kept = new Map<string, Set<string>>();
const ids = new Map<string, string>();
const fakeId = (column: string, real: string) => {
  const key = `${column}\0${real}`;
  let fake = ids.get(key);
  if (!fake) {
    fake = `${column}-${String(ids.size + 1).padStart(6, '0')}`;
    ids.set(key, fake);
  }
  return fake;
};

let copied = 0;
for (const [table, rule] of Object.entries(RULES[agent] ?? {})) {
  const create = queryRows(
    source,
    "select sql from sqlite_master where type = 'table' and name = ?",
    [table],
  )[0]?.sql;
  if (typeof create !== 'string') throw new AnonymiseError(`${store} has no table ${table}`);
  target.run(create);
  const pathColumn = PATH_FILTER[`${agent}.${table}`];
  const rows = queryRows(
    source,
    `select * from "${table}" where ${rule.where?.(kept) ?? '1 = 1'}`,
  ).filter((row) => !pathColumn || inRoot(row[pathColumn]));
  for (const row of rows) {
    // Remember original values for later tables' filters (before they are rewritten).
    for (const column of [rule.remember, 'project_id', 'id'].filter(Boolean) as string[]) {
      if (typeof row[column] === 'string') {
        const set = kept.get(`${table}.${column}`) ?? new Set<string>();
        set.add(row[column] as string);
        kept.set(`${table}.${column}`, set);
      }
    }
    const values = Object.entries(row).map(([column, value]) => {
      if (typeof value !== 'string') return value;
      if (rule.ids?.includes(column)) return fakeId(column, value);
      if (rule.json?.includes(column)) {
        try {
          return JSON.stringify(scrub(JSON.parse(value)));
        } catch {
          return '[redacted]';
        }
      }
      return rule.keep.includes(column) ? rewrite(value) : '[redacted]';
    });
    const columns = Object.keys(row)
      .map((c) => `"${c}"`)
      .join(', ');
    target.run(
      `insert into "${table}" (${columns}) values (${values.map(() => '?').join(', ')})`,
      values as never,
    );
    copied++;
  }
}

const bytes = target.export();
source.close();
target.close();
check(Buffer.from(bytes).toString('latin1'), out);
writeFileSync(out, bytes);
console.log(`${out}: ${copied} rows`);
