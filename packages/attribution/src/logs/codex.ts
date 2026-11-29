// Codex session logs (spec section 6.2), format checked on 30 November 2026 against Codex CLI
// 0.171.0-alpha.13.2 (see fixtures/logs/README.md):
//   <CODEX_HOME or ~/.codex>/sessions/YYYY/MM/DD/rollout-*.jsonl, and archived_sessions/.
//   Older rollouts may be zstd-compressed (rollout-*.jsonl.zst).
//   The first record is session_meta {payload: {id, cwd}}. File edits are
//   event_msg {payload: {type: "item_completed", item: {type: "FileChange", status,
//   changes: {<absolute path>: {type: "add", content} | {type: "update", unified_diff,
//   move_path} | {type: "delete"}}}}}.
// Note: the ChatGPT desktop app's Work mode did not write rollouts in our test (its threads
// live in its own SQLite stores), so only Codex CLI and app-server sessions are read.
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
import { z } from 'zod';
import { splitText } from './diff.ts';
import { readJsonl } from './jsonl.ts';
import { isRelatedPath } from './paths.ts';

export interface CodexAdapterOptions {
  /** Default: CODEX_HOME, or ~/.codex. */
  codexHome?: string;
}

const RecordSchema = z.looseObject({
  type: z.string(),
  timestamp: z.string().optional(),
  payload: z.unknown().optional(),
});

const SessionMetaSchema = z.looseObject({ id: z.string().optional(), cwd: z.string() });

const ChangeSchema = z.discriminatedUnion('type', [
  z.looseObject({ type: z.literal('add'), content: z.string() }),
  z.looseObject({
    type: z.literal('update'),
    unified_diff: z.string(),
    move_path: z.string().nullable().optional(),
  }),
  z.looseObject({ type: z.literal('delete') }),
]);

const FileChangeSchema = z.looseObject({
  type: z.literal('item_completed'),
  item: z.looseObject({
    type: z.literal('FileChange'),
    status: z.string().optional(),
    changes: z.record(z.string(), ChangeSchema),
  }),
});

export interface DiffHunk {
  /** Context and added lines, in order. */
  lines: string[];
  /** Indexes of the added lines in `lines`. */
  added: number[];
}

/**
 * Parses a unified diff into hunks of context and added lines (removed lines are dropped).
 * Lines before the first "@@" (such as "--- a/x" and "+++ b/x") are headers; inside a hunk,
 * "+++i;" is an added line "++i;".
 */
export function parseUnifiedDiff(diff: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let hunk: DiffHunk | undefined;
  for (const line of splitText(diff)) {
    if (line.startsWith('@@')) {
      hunk = { lines: [], added: [] };
      hunks.push(hunk);
    } else if (!hunk) {
      // file headers before the first hunk
    } else if (line.startsWith('+')) {
      hunk.added.push(hunk.lines.length);
      hunk.lines.push(line.slice(1));
    } else if (line.startsWith(' ')) {
      hunk.lines.push(line.slice(1));
    } else if (line === '') {
      hunk.lines.push('');
    }
    // "-" lines were removed; "\ No newline at end of file" is not a line.
  }
  return hunks.filter((h) => h.added.length > 0);
}

/** One file in an apply_patch patch (the format Codex's patch tool takes). */
export interface PatchFile {
  path: string;
  /** Rename target ("*** Move to:"), if any. */
  moveTo?: string;
  kind: 'add' | 'update' | 'delete';
  hunks: DiffHunk[];
}

/**
 * Parses apply_patch text: "*** Begin Patch", then per file "*** Add File: p" (+ lines),
 * "*** Update File: p" (optional "*** Move to: q", then "@@" hunks of " ", "-" and "+"
 * lines) or "*** Delete File: p", then "*** End Patch".
 */
export function parseApplyPatch(text: string): PatchFile[] {
  const files: PatchFile[] = [];
  let current: PatchFile | undefined;
  let hunk: DiffHunk | undefined;
  const start = text.indexOf('*** Begin Patch');
  if (start === -1) return [];
  for (const line of splitText(text.slice(start))) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    if (header) {
      const kind = (header[1] as string).toLowerCase() as PatchFile['kind'];
      current = { path: (header[2] as string).trim(), kind, hunks: [] };
      hunk = kind === 'add' ? { lines: [], added: [] } : undefined;
      if (hunk) current.hunks.push(hunk);
      files.push(current);
      continue;
    }
    if (!current || line === '*** Begin Patch' || line === '*** End of File') continue;
    if (line === '*** End Patch') break;
    const move = /^\*\*\* Move to: (.+)$/.exec(line);
    if (move) {
      current.moveTo = (move[1] as string).trim();
    } else if (line.startsWith('@@')) {
      hunk = { lines: [], added: [] };
      current.hunks.push(hunk);
    } else if (current.kind === 'update' && !hunk && /^[ +-]/.test(line)) {
      // A hunk without an "@@" line starts at the first change line.
      hunk = { lines: [], added: [] };
      current.hunks.push(hunk);
      pushPatchLine(hunk, line);
    } else if (hunk) {
      pushPatchLine(hunk, line);
    }
  }
  for (const file of files) file.hunks = file.hunks.filter((h) => h.added.length > 0);
  return files;
}

function pushPatchLine(hunk: DiffHunk, line: string): void {
  if (line.startsWith('+')) {
    hunk.added.push(hunk.lines.length);
    hunk.lines.push(line.slice(1));
  } else if (line.startsWith(' ')) {
    hunk.lines.push(line.slice(1));
  }
  // "-" lines were removed.
}

const ApplyPatchCallSchema = z.looseObject({
  type: z.enum(['custom_tool_call', 'function_call']),
  name: z.literal('apply_patch'),
  input: z.string().optional(),
  arguments: z.string().optional(),
});

async function* parseCodexLog(
  file: string,
  onWarning: (w: LogWarning) => void,
): AsyncIterable<WriteEvent> {
  let sessionId = '';
  let cwd: string | undefined;
  // Current rollouts record each applied change as a FileChange item. Older ones (Codex 0.61
  // to 0.70, checked on 30 November 2026) only hold the apply_patch tool calls. Both are
  // collected; a rollout with any FileChange uses those only, so no edit counts twice.
  const fileChanges: WriteEvent[] = [];
  const patchCalls: WriteEvent[] = [];
  let sawFileChange = false;
  const resolve = (path: string) => (isAbsolute(path) || !cwd ? path : join(cwd, path));

  for await (const { line, value } of readJsonl(file, onWarning)) {
    const record = RecordSchema.safeParse(value);
    if (!record.success) {
      onWarning({ file, line, message: 'Skipped a record without the expected Codex fields.' });
      continue;
    }
    const { type, payload, timestamp } = record.data;
    if (type === 'session_meta' || type === 'turn_context') {
      const meta = SessionMetaSchema.safeParse(payload);
      if (meta.success) {
        if (type === 'session_meta') sessionId = meta.data.id ?? sessionId;
        cwd = meta.data.cwd;
      } else if (type === 'session_meta') {
        onWarning({ file, line, message: 'Skipped session metadata with an unexpected shape.' });
      }
      continue;
    }
    if (!timestamp) continue;
    const base = { agent: 'codex' as const, sessionId, timestamp };
    const payloadType = (payload as { type?: unknown } | null)?.type;

    if (
      type === 'response_item' &&
      (payloadType === 'custom_tool_call' || payloadType === 'function_call')
    ) {
      const call = ApplyPatchCallSchema.safeParse(payload);
      if (!call.success) continue;
      const text = call.data.input ?? call.data.arguments ?? '';
      for (const patched of parseApplyPatch(text)) {
        patchCalls.push(
          ...eventsForPatchFile(base, resolve(patched.moveTo ?? patched.path), patched),
        );
      }
      continue;
    }

    const itemType = (payload as { item?: { type?: unknown } } | null)?.item?.type;
    if (type !== 'event_msg' || payloadType !== 'item_completed' || itemType !== 'FileChange') {
      continue;
    }
    sawFileChange = true;
    const change = FileChangeSchema.safeParse(payload);
    if (!change.success) {
      onWarning({ file, line, message: 'Skipped a file change with an unexpected shape.' });
      continue;
    }
    const { status, changes } = change.data.item;
    if (status !== undefined && status !== 'completed') continue;
    for (const [path, detail] of Object.entries(changes)) {
      if (detail.type === 'add') {
        const lines = splitText(detail.content);
        fileChanges.push({
          ...base,
          file: resolve(path),
          kind: 'write',
          addedLines: lines,
          context: { lines, added: lines.map((_, i) => i), complete: true },
        });
      } else if (detail.type === 'update') {
        const hunks = parseUnifiedDiff(detail.unified_diff);
        fileChanges.push(
          ...eventsForPatchFile(base, resolve(detail.move_path ?? path), { kind: 'update', hunks }),
        );
      }
    }
  }
  yield* sawFileChange ? fileChanges : patchCalls;
}

/** Write events for one changed file: a whole new file, or one event per hunk. */
export function eventsForPatchFile(
  base: Pick<WriteEvent, 'agent' | 'sessionId' | 'timestamp'>,
  file: string,
  change: Pick<PatchFile, 'kind' | 'hunks'>,
): WriteEvent[] {
  if (change.kind === 'delete') return [];
  return change.hunks.map((hunk) => ({
    ...base,
    file,
    kind: change.kind === 'add' ? 'write' : 'patch',
    addedLines: hunk.added.map((i) => hunk.lines[i] as string),
    context: { lines: hunk.lines, added: hunk.added, complete: change.kind === 'add' },
  }));
}

/** Rollout files under a folder, at any depth. */
async function rolloutFiles(dir: string): Promise<string[]> {
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await rolloutFiles(path)));
    else if (/^rollout-.*\.jsonl(\.zst)?$/.test(entry.name)) files.push(path);
  }
  return files;
}

/** The cwd from a rollout's session_meta record (read from the start of the file only). */
async function rolloutCwd(file: string): Promise<string | undefined> {
  let seen = 0;
  for await (const { value } of readJsonl(file)) {
    const record = value as { type?: unknown; payload?: { cwd?: unknown } } | null;
    if (record?.type === 'session_meta' && typeof record.payload?.cwd === 'string')
      return record.payload.cwd;
    if (++seen >= 5) break;
  }
  return undefined;
}

export function codexAdapter(options: CodexAdapterOptions = {}): AgentAdapter {
  const home = options.codexHome ?? process.env.CODEX_HOME ?? join(homedir(), '.codex');
  return {
    id: 'codex',
    capability: 'lines',
    async locate(repoRoot) {
      const files = [
        ...(await rolloutFiles(join(home, 'sessions'))),
        ...(await rolloutFiles(join(home, 'archived_sessions'))),
      ].sort();
      const found: string[] = [];
      for (const file of files) {
        const cwd = await rolloutCwd(file);
        if (cwd !== undefined && isRelatedPath(cwd, repoRoot)) found.push(file);
      }
      return found;
    },
    parse(file, onWarning = () => {}) {
      return parseCodexLog(file, onWarning);
    },
  };
}
