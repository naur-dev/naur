// Shared anonymisation rules for agent log fixtures (anonymise.ts for JSONL logs,
// anonymise-sqlite.ts for SQLite stores). See README.md, "Anonymisation".
import { homedir, userInfo } from 'node:os';

/** String values kept for every agent (after path and ID rewriting). */
const KEEP_SHARED = ['type', 'timestamp', 'cwd', 'id', 'name', 'role', 'status'];

/**
 * Extra keys kept per agent: what its adapter reads, plus harmless metadata. Kept per agent so
 * that adding an agent never changes another agent's fixtures.
 */
const KEEP_BY_AGENT: Record<string, string[]> = {
  'claude-code': [
    'sessionId',
    'uuid',
    'parentUuid',
    'version',
    'tool_use_id',
    'file_path',
    'content',
    'old_string',
    'new_string',
    'filePath',
    'oldString',
    'newString',
    'originalFile',
    'lines',
    'model',
    'entrypoint',
    'userType',
    'stop_reason',
    'notebook_path',
    'new_source',
    'edit_mode',
    'cell_id',
    'session_id',
    'thread_id',
    'turn_id',
    'unified_diff',
    'move_path',
    'cli_version',
    'originator',
    'source',
    'model_provider',
    'call_id',
  ],
  copilot: [
    'sessionId',
    'producer',
    'copilotVersion',
    'startTime',
    'gitRoot',
    'toolCallId',
    'toolName',
    'arguments',
    'model',
    'turnId',
    'parentId',
  ],
  opencode: [
    'tool',
    'callID',
    'filePath',
    'oldString',
    'newString',
    'content',
    'patch',
    'file',
    'filepath',
    'directory',
    'worktree',
    'path',
    'vcs',
    'sessionID',
    'messageID',
    'agent',
    'providerID',
    'modelID',
    'version',
  ],
  cursor: [
    'hash',
    'source',
    'fileExtension',
    'fileName',
    'gitPath',
    'content',
    'model',
    'key',
    'requestId',
    'conversationId',
  ],
};
// Codex fixtures were made with the same keys as Claude Code's (one list in Phase 4).
KEEP_BY_AGENT.codex = KEEP_BY_AGENT['claude-code'] as string[];

/**
 * Keys whose whole value is replaced, per agent: opaque payloads whose inner keys (such as
 * `id`) would otherwise pass the allow-list.
 */
const REDACT_WHOLE_BY_AGENT: Record<string, string[]> = {
  copilot: ['reasoningBlocks', 'reasoningOpaque', 'encryptedContent', 'reasoningText'],
};

/** A problem that stops a script (bad arguments, or personal data left in the output). */
export class AnonymiseError extends Error {
  override readonly name = 'AnonymiseError';
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A path in any spelling: either separator (JSON-escaped or not), any case. */
const pathPattern = (path: string, flags: string) =>
  new RegExp(
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]+/)
      .map(escapeRegExp)
      .join('[\\\\/]+'),
    flags,
  );

export interface Scrubber {
  /** Rewrites the capture path to "__REPO__" and IDs to stable fake IDs. */
  rewrite(text: string): string;
  /** Scrubs a JSON value: strings under keys not on the allow-list become "[redacted]". */
  scrub(value: unknown, key?: string): unknown;
  /** True if a string is a path inside the capture repository. */
  inRoot(path: unknown): boolean;
  /** Throws if the text still contains a personal marker (names only the keys near it). */
  check(text: string, out: string): void;
}

export function createScrubber(agent: string, root: string): Scrubber {
  const keep = new Set([...KEEP_SHARED, ...(KEEP_BY_AGENT[agent] ?? [])]);
  const rootPattern = pathPattern(root, 'gi');
  const ids = new Map<string, string>();
  const fakeId = (real: string, prefix: string) => {
    let fake = ids.get(real);
    if (!fake) {
      const n = String(ids.size + 1).padStart(12, '0');
      fake = prefix ? `${prefix}${n}` : `00000000-0000-4000-8000-${n}`;
      ids.set(real, fake);
    }
    return fake;
  };

  const rewrite = (text: string) =>
    text
      .replace(rootPattern, '__REPO__')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) =>
        fakeId(m, ''),
      )
      .replace(
        /\b(custom_call_|toolu_|msg_|req_|call_|ses_|prt_|prj_)[A-Za-z0-9]+/g,
        (m, prefix: string) => fakeId(m, prefix),
      );

  const redactWhole = new Set(REDACT_WHOLE_BY_AGENT[agent] ?? []);
  const scrub = (value: unknown, key?: string): unknown => {
    // Opaque payloads (encrypted or encoded reasoning) are dropped whole, whatever their shape.
    if (key !== undefined && redactWhole.has(key)) return '[redacted]';
    // A session started outside the capture repository (the capture ran from another project)
    // is recorded as if it started in the repository; tests build the ancestor case themselves.
    if (key === 'cwd' && typeof value === 'string' && !rewrite(value).startsWith('__REPO__')) {
      return '__REPO__';
    }
    if (typeof value === 'string')
      return key !== undefined && keep.has(key) ? rewrite(value) : '[redacted]';
    if (Array.isArray(value)) return value.map((v) => scrub(v, key));
    if (value && typeof value === 'object') {
      const result: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        // Keys can be paths (Codex `changes`) or tool IDs (Claude `wireToolInputs`): such entries
        // are judged by their parent's key, and the key itself is rewritten like a value.
        const isDataKey = /[\\/]/.test(k) || /^(toolu_|call_)/.test(k);
        result[rewrite(k)] = scrub(v, isDataKey ? key : k);
      }
      return result;
    }
    return value;
  };

  const inRoot = (path: unknown) => {
    const hit = typeof path === 'string' && rootPattern.test(path);
    rootPattern.lastIndex = 0;
    return hit;
  };

  // Markers worked out on the machine that runs the script, so nobody's names or folders are
  // committed: the OS user name, the home folder, the capture path and folder name, temp-folder
  // markers, and extra markers in NAUR_ANON_MARKERS (comma-separated).
  const forbidden = [
    userInfo().username,
    homedir(),
    root,
    // The capture folder's own name, when it is distinctive (a short name such as "copilot" is
    // also an ordinary word in the log; the full path above still catches the folder).
    ...[
      root
        .split(/[\\/]+/)
        .filter(Boolean)
        .at(-1) ?? '',
    ].filter((name) => name.length >= 10),
    'AppData',
    'scratchpad',
    ...(process.env.NAUR_ANON_MARKERS ?? '').split(','),
  ]
    .map((marker) => marker.trim())
    .filter((marker) => marker.length >= 3)
    .map((marker) => pathPattern(marker, 'i'));

  const check = (text: string, out: string) => {
    for (const marker of forbidden) {
      const hit = marker.exec(text);
      if (!hit) continue;
      const keys = [...text.slice(Math.max(0, hit.index - 400), hit.index).matchAll(/"(\w+)":/g)];
      throw new AnonymiseError(
        `refusing to write ${out}: it still contains "${hit[0]}" (near keys ${keys
          .slice(-4)
          .map((k) => k[1])
          .join(', ')})`,
      );
    }
  };

  return { rewrite, scrub, inRoot, check };
}
