// Claude Code session logs (spec section 6.2), format checked on 30 November 2026 against
// Claude Code 2.1.330 (see fixtures/logs/README.md):
//   <config dir>/projects/<encoded cwd>/<session id>.jsonl, plus subagent logs in subfolders.
//   The config dir is CLAUDE_CONFIG_DIR, or ~/.claude.
//   Every record has `cwd`, `sessionId` and `timestamp`. An assistant record's message.content
//   holds tool_use blocks; file tools are Write {file_path, content}, Edit {file_path,
//   old_string, new_string, replace_all} and MultiEdit {file_path, edits[]}. NotebookEdit is not
//   read: an .ipynb file stores cell source as JSON strings, so its lines could never match.
//   The next user record holds the tool_result and a `toolUseResult` with `originalFile`
//   (the file before the edit), so the whole file after the edit can be rebuilt.
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
import { z } from 'zod';
import { addedLineIndexes, splitText } from './diff.ts';
import { readJsonl } from './jsonl.ts';
import { claudeProjectFolder, isRelatedPath } from './paths.ts';

export interface ClaudeCodeAdapterOptions {
  /** Default: CLAUDE_CONFIG_DIR, or ~/.claude. */
  configDir?: string;
}

const RecordSchema = z.looseObject({
  type: z.string(),
  timestamp: z.string().optional(),
  sessionId: z.string().optional(),
  cwd: z.string().optional(),
  message: z.looseObject({ content: z.unknown() }).optional(),
  toolUseResult: z.unknown().optional(),
});

const EditSchema = z.looseObject({
  old_string: z.string(),
  new_string: z.string(),
  replace_all: z.boolean().optional(),
});

const ToolInputs = {
  Write: z.looseObject({ file_path: z.string(), content: z.string() }),
  Edit: EditSchema.extend({ file_path: z.string() }),
  MultiEdit: z.looseObject({ file_path: z.string(), edits: z.array(EditSchema) }),
} as const;
type ToolName = keyof typeof ToolInputs;

const ToolUseSchema = z.looseObject({
  type: z.literal('tool_use'),
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
});
const ToolResultSchema = z.looseObject({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  is_error: z.boolean().optional(),
});
const ResultDetailsSchema = z.looseObject({ originalFile: z.string().nullable().optional() });

interface PendingCall {
  name: ToolName;
  input: Record<string, unknown>;
  timestamp: string;
  sessionId: string;
  cwd: string | undefined;
}

const isToolName = (name: string): name is ToolName => Object.hasOwn(ToolInputs, name);

/** Applies one Edit to a file's text the way the tool does (first match, or all with replace_all). */
function applyEdit(text: string, edit: z.infer<typeof EditSchema>): string | undefined {
  const at = text.indexOf(edit.old_string);
  if (at === -1 || edit.old_string === '') return undefined;
  return edit.replace_all
    ? text.split(edit.old_string).join(edit.new_string)
    : text.slice(0, at) + edit.new_string + text.slice(at + edit.old_string.length);
}

/** The event for one completed file-tool call. */
function eventFor(
  call: PendingCall,
  originalFile: string | null | undefined,
): WriteEvent | undefined {
  const base = {
    agent: 'claude-code' as const,
    sessionId: call.sessionId,
    timestamp: call.timestamp,
  };
  const resolve = (path: string) => (isAbsolute(path) || !call.cwd ? path : join(call.cwd, path));

  if (call.name === 'Write') {
    const input = ToolInputs.Write.parse(call.input);
    const lines = splitText(input.content);
    return {
      ...base,
      file: resolve(input.file_path),
      kind: 'write',
      addedLines: lines,
      context: { lines, added: lines.map((_, i) => i), complete: true },
    };
  }

  let edits: z.infer<typeof EditSchema>[];
  let filePath: string;
  if (call.name === 'MultiEdit') {
    const input = ToolInputs.MultiEdit.parse(call.input);
    edits = input.edits;
    filePath = input.file_path;
  } else {
    const input = ToolInputs.Edit.parse(call.input);
    edits = [input];
    filePath = input.file_path;
  }
  const file = resolve(filePath);
  const added = edits.flatMap((edit) => {
    const oldLines = splitText(edit.old_string);
    const newLines = splitText(edit.new_string);
    return addedLineIndexes(oldLines, newLines).map((i) => newLines[i] as string);
  });
  if (typeof originalFile !== 'string') {
    // No file text in the log: the edit's own new text is the only context.
    const newLines = edits.flatMap((edit) => splitText(edit.new_string));
    const addedIndexes = edits.flatMap((edit, n) => {
      const offset = edits.slice(0, n).reduce((sum, e) => sum + splitText(e.new_string).length, 0);
      return addedLineIndexes(splitText(edit.old_string), splitText(edit.new_string)).map(
        (i) => i + offset,
      );
    });
    return {
      ...base,
      file,
      kind: 'edit',
      addedLines: added,
      context: { lines: newLines, added: addedIndexes, complete: false },
    };
  }

  // Rebuild the whole file after the edits; the added lines are a line diff of before and after.
  let text = originalFile;
  for (const edit of edits) {
    const applied = applyEdit(text, edit);
    if (applied === undefined) return { ...base, file, kind: 'edit', addedLines: added };
    text = applied;
  }
  const before = splitText(originalFile);
  const after = splitText(text);
  const addedIndexes = addedLineIndexes(before, after);
  return {
    ...base,
    file,
    kind: 'edit',
    addedLines: addedIndexes.map((i) => after[i] as string),
    context: { lines: after, added: addedIndexes, complete: true },
  };
}

async function* parseClaudeLog(
  file: string,
  onWarning: (w: LogWarning) => void,
): AsyncIterable<WriteEvent> {
  const pending = new Map<string, PendingCall>();
  for await (const { line, value } of readJsonl(file, onWarning)) {
    const record = RecordSchema.safeParse(value);
    if (!record.success) {
      onWarning({
        file,
        line,
        message: 'Skipped a record without the expected Claude Code fields.',
      });
      continue;
    }
    const { type, message, timestamp, sessionId, cwd } = record.data;
    if (type !== 'assistant' && type !== 'user') continue;
    if (
      message !== undefined &&
      !Array.isArray(message.content) &&
      typeof message.content !== 'string'
    ) {
      onWarning({
        file,
        line,
        message: `Skipped a ${type} record whose message has an unexpected shape.`,
      });
      continue;
    }
    if (!message) {
      onWarning({ file, line, message: `Skipped a ${type} record without a message.` });
      continue;
    }
    const blocks: unknown[] = Array.isArray(message.content) ? message.content : [];

    if (type === 'assistant') {
      for (const block of blocks) {
        const use = ToolUseSchema.safeParse(block);
        if (!use.success || !isToolName(use.data.name)) continue;
        const input = ToolInputs[use.data.name].safeParse(use.data.input);
        if (!input.success) {
          onWarning({
            file,
            line,
            message: `Skipped a ${use.data.name} call with unexpected input.`,
          });
          continue;
        }
        pending.set(use.data.id, {
          name: use.data.name,
          input: input.data as Record<string, unknown>,
          timestamp: timestamp ?? '',
          sessionId: sessionId ?? '',
          cwd,
        });
      }
      continue;
    }

    for (const block of blocks) {
      const result = ToolResultSchema.safeParse(block);
      if (!result.success) continue;
      const call = pending.get(result.data.tool_use_id);
      if (!call) continue;
      pending.delete(result.data.tool_use_id);
      if (result.data.is_error) continue; // the tool did not change the file
      const details = ResultDetailsSchema.safeParse(record.data.toolUseResult);
      const event = eventFor(
        { ...call, timestamp: timestamp ?? call.timestamp },
        details.success ? details.data.originalFile : undefined,
      );
      if (event?.timestamp) yield event;
    }
  }
  // Calls whose result is missing (the log ends mid-turn): their input is all there is.
  for (const call of pending.values()) {
    const event = eventFor(call, undefined);
    if (event?.timestamp) yield event;
  }
}

/** All .jsonl files under a folder (subagent logs live in subfolders). */
async function jsonlFiles(dir: string): Promise<string[]> {
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await jsonlFiles(path)));
    else if (entry.name.endsWith('.jsonl')) files.push(path);
  }
  return files;
}

/** The working directory a session log was recorded in (the first record that has one). */
async function sessionCwd(file: string): Promise<string | undefined> {
  for await (const { value } of readJsonl(file)) {
    const cwd = (value as { cwd?: unknown } | null)?.cwd;
    if (typeof cwd === 'string') return cwd;
  }
  return undefined;
}

export function claudeCodeAdapter(options: ClaudeCodeAdapterOptions = {}): AgentAdapter {
  const configDir =
    options.configDir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  return {
    id: 'claude-code',
    capability: 'lines',
    async locate(repoRoot) {
      // Folder names encode the session's cwd. Candidates are the repository's own folder, its
      // parents' and its subfolders' (agents are often started one level up); the cwd recorded
      // in the log decides.
      const projects = join(configDir, 'projects');
      const encodedRoot = claudeProjectFolder(repoRoot).toLowerCase();
      let folders: string[];
      try {
        folders = await readdir(projects);
      } catch {
        return [];
      }
      const found: string[] = [];
      for (const folder of folders.sort()) {
        const encoded = folder.toLowerCase();
        if (!encodedRoot.startsWith(encoded) && !encoded.startsWith(encodedRoot)) continue;
        for (const file of await jsonlFiles(join(projects, folder))) {
          const cwd = await sessionCwd(file);
          if (cwd !== undefined && isRelatedPath(cwd, repoRoot)) found.push(file);
        }
      }
      return found;
    },
    parse(file, onWarning = () => {}) {
      return parseClaudeLog(file, onWarning);
    },
  };
}
