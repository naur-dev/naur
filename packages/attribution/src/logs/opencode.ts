// OpenCode session store (spec section 6.2), format checked on 30 November 2026 against
// OpenCode 1.19.6 (see FORMATS.md and fixtures/logs/opencode):
//   <XDG_DATA_HOME or ~/.local/share>/opencode/opencode.db (SQLite, WAL mode)
//   session(id, directory, ...); part(id, message_id, session_id, data) where data is JSON.
//   Tool calls are parts {type: "tool", tool, state: {status, input, metadata, time: {end}}}:
//   write {filePath, content}; edit {filePath, oldString, newString} with a unified diff in
//   metadata.filediff.patch (context lines included).
// A newer store layout (session_v2, session_message, session_part) was seen on the
// maintainer's machine, written by another OpenCode build. Its parts were not captured, so
// such a store is found but read as "session detection only" until a capture verifies it.
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
import { z } from 'zod';
import { eventsForPatchFile, parseUnifiedDiff } from './codex.ts';
import { addedLineIndexes, splitText } from './diff.ts';
import { isRelatedPath } from './paths.ts';
import { openSqlite, queryRows, tableNames } from './sqlite.ts';

export interface OpenCodeAdapterOptions {
  /** The folder holding opencode/opencode.db. Default: XDG_DATA_HOME, or ~/.local/share. */
  dataDir?: string;
}

const ToolPartSchema = z.looseObject({
  type: z.literal('tool'),
  tool: z.string(),
  state: z.looseObject({
    status: z.string(),
    input: z.looseObject({}).optional(),
    metadata: z.looseObject({}).optional(),
    time: z.looseObject({ end: z.number().optional(), start: z.number().optional() }).optional(),
  }),
});

const WriteInput = z.looseObject({ filePath: z.string(), content: z.string() });
const EditInput = z.looseObject({
  filePath: z.string(),
  oldString: z.string(),
  newString: z.string(),
});
const FileDiff = z.looseObject({ filediff: z.looseObject({ patch: z.string() }) });

/** Which layout a store uses. */
function layoutOf(tables: Set<string>): 'v1' | 'v2' | undefined {
  if (tables.has('session') && tables.has('part')) return 'v1';
  if (tables.has('session_v2')) return 'v2';
  return undefined;
}

function eventsForPart(
  data: unknown,
  directory: string | undefined,
  sessionId: string,
): WriteEvent[] {
  const part = ToolPartSchema.safeParse(data);
  if (!part.success || part.data.state.status !== 'completed') return [];
  const time = part.data.state.time?.end ?? part.data.state.time?.start;
  if (time === undefined) return [];
  const base = { agent: 'opencode' as const, sessionId, timestamp: new Date(time).toISOString() };
  const resolve = (path: string) => (isAbsolute(path) || !directory ? path : join(directory, path));
  const input = part.data.state.input;

  if (part.data.tool === 'write') {
    const write = WriteInput.safeParse(input);
    if (!write.success) return [];
    const lines = splitText(write.data.content);
    return [
      {
        ...base,
        file: resolve(write.data.filePath),
        kind: 'write',
        addedLines: lines,
        context: { lines, added: lines.map((_, i) => i), complete: true },
      },
    ];
  }
  if (part.data.tool === 'edit') {
    const edit = EditInput.safeParse(input);
    if (!edit.success) return [];
    const diff = FileDiff.safeParse(part.data.state.metadata);
    const file = resolve(edit.data.filePath);
    if (diff.success) {
      return eventsForPatchFile(base, file, {
        kind: 'update',
        hunks: parseUnifiedDiff(diff.data.filediff.patch),
      });
    }
    // No diff recorded: the added lines are those of the new text that are not in the old text
    // (spec section 6.3, step 1), with the new text as their context.
    const lines = splitText(edit.data.newString);
    const added = addedLineIndexes(splitText(edit.data.oldString), lines);
    return [
      {
        ...base,
        file,
        kind: 'edit',
        addedLines: added.map((i) => lines[i] as string),
        context: { lines, added, complete: false },
      },
    ];
  }
  return [];
}

/** Tool names read as file edits. Others that look like file writes are reported once. */
const READ_TOOLS = new Set(['write', 'edit']);
const LOOKS_LIKE_A_WRITE = /edit|write|patch|create|replace|insert/i;

async function* parseOpenCodeStore(
  file: string,
  onWarning: (w: LogWarning) => void,
): AsyncIterable<WriteEvent> {
  let db: Awaited<ReturnType<typeof openSqlite>>;
  try {
    db = await openSqlite(file);
  } catch (error) {
    onWarning({ file, message: error instanceof Error ? error.message : String(error) });
    return;
  }
  try {
    const tables = tableNames(db);
    const layout = layoutOf(tables);
    if (layout === 'v1' && tables.has('session_v2')) {
      onWarning({
        file,
        message:
          'This OpenCode store has both layouts; only the older one (session, part) is read, so sessions recorded in session_v2 are not attributed.',
      });
    }
    if (layout === 'v2') {
      onWarning({
        file,
        message:
          'This OpenCode store uses a newer layout (session_v2) that naur cannot read yet: session detection only.',
      });
      return;
    }
    if (layout !== 'v1') {
      onWarning({ file, message: 'Not an OpenCode store: it has no session and part tables.' });
      return;
    }
    const directories = new Map(
      queryRows(db, 'select id, directory from session').map((r) => [
        String(r.id),
        String(r.directory),
      ]),
    );
    const rows = queryRows(db, 'select session_id, data from part order by time_created, id');
    const unread = new Set<string>();
    for (const row of rows) {
      let data: unknown;
      try {
        data = JSON.parse(String(row.data));
      } catch {
        onWarning({ file, message: 'Skipped a part whose data is not valid JSON.' });
        continue;
      }
      const tool = (data as { type?: unknown; tool?: unknown } | null)?.tool;
      if (typeof tool === 'string' && !READ_TOOLS.has(tool) && LOOKS_LIKE_A_WRITE.test(tool)) {
        unread.add(tool);
      }
      const sessionId = String(row.session_id);
      yield* eventsForPart(data, directories.get(sessionId), sessionId);
    }
    if (unread.size > 0) {
      onWarning({
        file,
        message: `Not read (format not verified): edits made with the tool(s) ${[...unread].sort().join(', ')}.`,
      });
    }
  } catch (error) {
    onWarning({
      file,
      message: `Could not read the OpenCode store: ${error instanceof Error ? error.message : String(error)}`,
    });
  } finally {
    db.close();
  }
}

/** The session directories in a store (either layout). */
async function storeDirectories(file: string): Promise<string[]> {
  try {
    const db = await openSqlite(file);
    try {
      const layout = layoutOf(tableNames(db));
      const table = layout === 'v1' ? 'session' : layout === 'v2' ? 'session_v2' : undefined;
      if (!table) return [];
      return queryRows(
        db,
        `select distinct directory from ${table} where directory is not null`,
      ).map((r) => String(r.directory));
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

export function opencodeAdapter(options: OpenCodeAdapterOptions = {}): AgentAdapter {
  const dataDir =
    options.dataDir ?? process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share');
  return {
    id: 'opencode',
    capability: 'lines',
    async locate(repoRoot) {
      const store = join(dataDir, 'opencode', 'opencode.db');
      try {
        await stat(store);
      } catch {
        return [];
      }
      const directories = await storeDirectories(store);
      return directories.some((dir) => isRelatedPath(dir, repoRoot)) ? [store] : [];
    },
    async capabilityOf(file) {
      try {
        const db = await openSqlite(file);
        try {
          return layoutOf(tableNames(db)) === 'v1' ? 'lines' : 'sessions-only';
        } finally {
          db.close();
        }
      } catch {
        return 'sessions-only';
      }
    },
    parse(file, onWarning = () => {}) {
      return parseOpenCodeStore(file, onWarning);
    },
  };
}
