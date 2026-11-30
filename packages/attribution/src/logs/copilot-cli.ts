// GitHub Copilot CLI session logs (spec section 6.2), format checked on 30 November 2026
// against Copilot CLI 1.0.117 (see FORMATS.md and fixtures/logs/copilot):
//   <COPILOT_HOME or ~/.copilot>/session-state/<session id>/events.jsonl
//   Each line is {type, data, id, timestamp, parentId}. session.start has data.context.cwd;
//   session.context_changed has data.cwd and data.gitRoot. File edits are apply_patch calls:
//   tool.execution_start {toolCallId, toolName: "apply_patch", arguments: "<patch text>"},
//   then tool.execution_complete {toolCallId, success}. The patch text is the same format as
//   Codex's apply_patch ("*** Begin Patch", "*** Add File:", "*** Update File:", hunks).
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { AgentAdapter, LogWarning, WriteEvent } from '@naur/core';
import { z } from 'zod';
import { eventsForPatchFile, parseApplyPatch } from './codex.ts';
import { readJsonl } from './jsonl.ts';
import { isRelatedPath } from './paths.ts';

export interface CopilotCliAdapterOptions {
  /** Default: COPILOT_HOME, or ~/.copilot. */
  copilotHome?: string;
}

const EventSchema = z.looseObject({
  type: z.string(),
  timestamp: z.string().optional(),
  data: z.unknown().optional(),
});

const StartSchema = z.looseObject({
  toolCallId: z.string(),
  toolName: z.string(),
  arguments: z.unknown().optional(),
});
const CompleteSchema = z.looseObject({ toolCallId: z.string(), success: z.boolean().optional() });

/** The working directories a session reports (session.start and session.context_changed). */
function cwdsOf(type: string, data: unknown): string[] {
  const record = data as { context?: { cwd?: unknown }; cwd?: unknown; gitRoot?: unknown } | null;
  const values = type === 'session.start' ? [record?.context?.cwd] : [record?.cwd, record?.gitRoot];
  return values.filter((v): v is string => typeof v === 'string');
}

async function* parseCopilotLog(
  file: string,
  onWarning: (w: LogWarning) => void,
): AsyncIterable<WriteEvent> {
  // The session folder's name, unless session.start says otherwise.
  let sessionId = basename(dirname(file));
  const unread = new Set<string>();
  let cwd: string | undefined;
  const pending = new Map<string, { text: string; cwd: string | undefined }>();
  for await (const { line, value } of readJsonl(file, onWarning)) {
    const event = EventSchema.safeParse(value);
    if (!event.success) {
      onWarning({
        file,
        line,
        message: 'Skipped a record without the expected Copilot CLI fields.',
      });
      continue;
    }
    const { type, data, timestamp } = event.data;
    if (type === 'session.start') {
      const id = (data as { sessionId?: unknown } | null)?.sessionId;
      if (typeof id === 'string' && id) sessionId = id;
    }
    if (type === 'session.start' || type === 'session.context_changed') {
      cwd = cwdsOf(type, data)[0] ?? cwd;
      continue;
    }
    if (type === 'tool.execution_start') {
      const start = StartSchema.safeParse(data);
      if (!start.success) continue;
      if (start.data.toolName !== 'apply_patch') {
        // Other models may edit with other tools; their format is not verified yet.
        if (LOOKS_LIKE_A_WRITE.test(start.data.toolName)) unread.add(start.data.toolName);
        continue;
      }
      if (typeof start.data.arguments !== 'string') {
        onWarning({ file, line, message: 'Skipped an apply_patch call without patch text.' });
        continue;
      }
      pending.set(start.data.toolCallId, { text: start.data.arguments, cwd });
      continue;
    }
    if (type === 'tool.execution_complete') {
      const complete = CompleteSchema.safeParse(data);
      if (!complete.success) continue;
      const call = pending.get(complete.data.toolCallId);
      if (!call) continue;
      pending.delete(complete.data.toolCallId);
      if (complete.data.success === false || !timestamp) continue;
      const resolve = (path: string) =>
        isAbsolute(path) || !call.cwd ? path : join(call.cwd, path);
      for (const patched of parseApplyPatch(call.text)) {
        yield* eventsForPatchFile(
          { agent: 'copilot', sessionId, timestamp },
          resolve(patched.moveTo ?? patched.path),
          patched,
        );
      }
    }
  }
  if (unread.size > 0) {
    onWarning({
      file,
      message: `Not read (format not verified): edits made with the tool(s) ${[...unread].sort().join(', ')}.`,
    });
  }
}

/** Tool names that look like file writes; only apply_patch is read (verified). */
const LOOKS_LIKE_A_WRITE = /edit|write|create|replace|insert|str_replace/i;

/**
 * The working directories a session log reports: session.start, and every
 * session.context_changed (a session can move into the repository later).
 */
async function sessionCwds(file: string): Promise<string[]> {
  const found: string[] = [];
  for await (const { value } of readJsonl(file)) {
    const record = value as { type?: unknown; data?: unknown } | null;
    if (record?.type === 'session.start' || record?.type === 'session.context_changed') {
      found.push(...cwdsOf(record.type, record.data));
    }
  }
  return found;
}

export function copilotCliAdapter(options: CopilotCliAdapterOptions = {}): AgentAdapter {
  const home = options.copilotHome ?? process.env.COPILOT_HOME ?? join(homedir(), '.copilot');
  return {
    id: 'copilot',
    capability: 'lines',
    async locate(repoRoot) {
      const stateDir = join(home, 'session-state');
      let sessions: string[];
      try {
        sessions = (await readdir(stateDir, { withFileTypes: true }))
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort();
      } catch {
        return [];
      }
      const found: string[] = [];
      for (const session of sessions) {
        const log = join(stateDir, session, 'events.jsonl');
        const cwds = await sessionCwds(log);
        if (cwds.some((cwd) => isRelatedPath(cwd, repoRoot))) found.push(log);
      }
      return found;
    },
    parse(file, onWarning = () => {}) {
      return parseCopilotLog(file, onWarning);
    },
  };
}
