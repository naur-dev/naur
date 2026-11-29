// Cursor (agent CLI and editor) line tracking (spec section 6.2), format checked on
// 30 November 2026 against the Cursor agent CLI 2026.11.22 (see FORMATS.md and
// fixtures/logs/cursor):
//   <~/.cursor>/ai-tracking/ai-code-tracking.db (SQLite)
//   ai_code_hashes(hash, source, fileExtension, fileName, requestId, conversationId,
//   timestamp, model, createdAt): one row per line the agent added; `hash` is described in
//   cursor-hash.ts, fileName is the absolute path, timestamp is Unix milliseconds.
// Cursor's chat transcripts (~/.cursor/projects/<folder>/agent-transcripts/*.jsonl) hold only
// message text, and ~/.cursor/chats/**/store.db holds the conversation; neither shows which
// lines were written, so the tracking database is the evidence naur reads.
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
import { isRelatedPath } from './paths.ts';
import { openSqlite, queryRows, tableNames } from './sqlite.ts';

export interface CursorAdapterOptions {
  /** Default: ~/.cursor. */
  cursorHome?: string;
}

/**
 * SQL that keeps only rows for files inside a repository. The tracking database is shared by
 * every project Cursor worked in, so rows are filtered in SQL rather than all read. Cursor
 * stores the path in the editor's spelling: both separators are tried, and LIKE ignores the
 * case of ASCII letters (paths on Windows and macOS compare case-insensitively).
 */
export function repoFilter(repoRoot: string): { sql: string; params: string[] } {
  const root = repoRoot.replace(/[\\/]+$/, '');
  const escapeLike = (text: string) => text.replace(/[!%_]/g, (c) => `!${c}`);
  const spellings = [...new Set([root.replace(/\\/g, '/'), root.replace(/\//g, '\\')])];
  const params = spellings.flatMap((spelling) => [
    `${escapeLike(spelling)}/%`,
    `${escapeLike(spelling)}\\%`,
  ]);
  return {
    sql: params.map(() => "fileName like ? escape '!'").join(' or '),
    params,
  };
}

async function* parseCursorTracking(
  file: string,
  onWarning: (w: LogWarning) => void,
  repoRoot: string | undefined,
): AsyncIterable<WriteEvent> {
  let db: Awaited<ReturnType<typeof openSqlite>>;
  try {
    db = await openSqlite(file);
  } catch (error) {
    onWarning({ file, message: error instanceof Error ? error.message : String(error) });
    return;
  }
  try {
    if (!tableNames(db).has('ai_code_hashes')) {
      onWarning({
        file,
        message: 'Not a Cursor tracking database: it has no ai_code_hashes table.',
      });
      return;
    }
    const filter = repoRoot ? repoFilter(repoRoot) : { sql: '1 = 1', params: [] };
    const rows = queryRows(
      db,
      'select hash, fileName, conversationId, requestId, timestamp from ai_code_hashes ' +
        `where ${filter.sql} order by fileName, timestamp, hash`,
      filter.params,
    );
    // One event per file and write (request and time): its lines' hashes.
    const groups = new Map<
      string,
      { file: string; session: string; time: number; hashes: string[] }
    >();
    for (const row of rows) {
      const fileName = row.fileName;
      const time = Number(row.timestamp);
      if (typeof fileName !== 'string' || typeof row.hash !== 'string' || !Number.isFinite(time))
        continue;
      const session = String(row.conversationId ?? row.requestId ?? '');
      const key = `${fileName}\0${String(row.requestId ?? '')}\0${time}`;
      const group = groups.get(key) ?? { file: fileName, session, time, hashes: [] };
      group.hashes.push(row.hash);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      yield {
        agent: 'cursor',
        sessionId: group.session,
        timestamp: new Date(group.time).toISOString(),
        file: group.file,
        kind: 'edit',
        addedLines: [],
        lineHashes: { scheme: 'cursor-murmur3', hashes: group.hashes },
      };
    }
  } catch (error) {
    onWarning({
      file,
      message: `Could not read the Cursor tracking database: ${error instanceof Error ? error.message : String(error)}`,
    });
  } finally {
    db.close();
  }
}

/** True if a tracking database holds a hash for some file inside the repository. */
async function tracksRepo(file: string, repoRoot: string): Promise<boolean> {
  try {
    const db = await openSqlite(file);
    try {
      if (!tableNames(db).has('ai_code_hashes')) return false;
      const filter = repoFilter(repoRoot);
      const rows = queryRows(
        db,
        `select fileName from ai_code_hashes where ${filter.sql} limit 50`,
        filter.params,
      );
      return rows.some((r) => isRelatedPath(String(r.fileName), repoRoot));
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

export function cursorAdapter(options: CursorAdapterOptions = {}): AgentAdapter {
  const home = options.cursorHome ?? join(homedir(), '.cursor');
  return {
    id: 'cursor',
    capability: 'lines',
    async locate(repoRoot) {
      const store = join(home, 'ai-tracking', 'ai-code-tracking.db');
      try {
        await stat(store);
      } catch {
        return [];
      }
      return (await tracksRepo(store, repoRoot)) ? [store] : [];
    },
    parse(file, onWarning = () => {}, scope) {
      return parseCursorTracking(file, onWarning, scope?.repoRoot);
    },
  };
}
