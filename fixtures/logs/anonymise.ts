// Turns real agent session logs into committed, anonymised fixtures (Phase 4).
//
//   node fixtures/logs/anonymise.ts <agent> <capture-repo-root> <out.jsonl> <log.jsonl>...
//
// Only records that mention the capture repository are kept (Claude Code), or whole rollouts
// (Codex, one file per session). In every kept record:
//   - the capture repository's path becomes "__REPO__" (tests substitute a real folder),
//   - IDs (UUIDs, toolu_/msg_/req_/call_ IDs) become stable fake IDs,
//   - every string value whose key is not on the allow-list below is replaced by "[redacted]",
//     so prompts, reasoning, instructions, account IDs and tool output never reach the repo.
// The record structure (keys, nesting, arrays, numbers, booleans) is kept as captured.
// The script refuses to write output that still contains a personal marker.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';

/** String values kept (after path and ID rewriting): what an adapter needs, plus harmless metadata. */
const KEEP = new Set([
  // shared
  'type',
  'timestamp',
  'cwd',
  'id',
  'name',
  'role',
  'status',
  // Claude Code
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
  // Codex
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
]);

/** A problem that stops the script (bad arguments, or personal data left in the output). */
class AnonymiseError extends Error {
  override readonly name = 'AnonymiseError';
}

const [agent, root, out, ...logs] = process.argv.slice(2);
if (!agent || !root || !out || logs.length === 0) {
  throw new AnonymiseError(
    'usage: anonymise.ts <agent> <capture-repo-root> <out.jsonl> <log.jsonl>...',
  );
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Text that must never appear in a fixture, worked out on the machine that runs the script (so
 * nobody's names or folders are committed): the OS user name, the home folder, the capture
 * repository's path and folder name, temp-folder markers, and any extra markers listed in
 * NAUR_ANON_MARKERS (comma-separated).
 */
const FORBIDDEN: RegExp[] = [
  userInfo().username,
  homedir(),
  root,
  root
    .split(/[\\/]+/)
    .filter(Boolean)
    .at(-1) ?? '',
  'AppData',
  'scratchpad',
  ...(process.env.NAUR_ANON_MARKERS ?? '').split(','),
]
  .map((marker) => marker.trim())
  .filter((marker) => marker.length >= 3)
  .map(
    (marker) =>
      new RegExp(
        marker
          .split(/[\\/]+/)
          .map(escapeRegExp)
          .join('[\\\\/]+'),
        'i',
      ),
  );

// The repository path in any spelling: either separator, any case, JSON-escaped or not.
const rootPattern = new RegExp(
  root
    .replace(/[\\/]+$/, '')
    .split(/[\\/]+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\\\/]+'),
  'gi',
);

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

function rewrite(text: string): string {
  return text
    .replace(rootPattern, '__REPO__')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => fakeId(m, ''))
    .replace(/\b(toolu_|msg_|req_|call_)[A-Za-z0-9]+/g, (m, prefix: string) => fakeId(m, prefix));
}

function scrub(value: unknown, key: string | undefined): unknown {
  // A session started outside the capture repository (the capture ran from another project)
  // is recorded as if it started in the repository; tests build the ancestor case themselves.
  if (key === 'cwd' && typeof value === 'string' && !rewrite(value).startsWith('__REPO__')) {
    return '__REPO__';
  }
  if (typeof value === 'string')
    return key !== undefined && KEEP.has(key) ? rewrite(value) : '[redacted]';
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
}

const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Read']);
const inRoot = (path: unknown) => {
  const hit = typeof path === 'string' && rootPattern.test(path);
  rootPattern.lastIndex = 0;
  return hit;
};

interface ClaudeRecord {
  message?: { content?: unknown };
  toolUseResult?: { filePath?: unknown; file?: { filePath?: unknown } };
}

/**
 * Claude Code: a record is kept if it is a file-tool call on the capture repository, or the
 * result of one. Records of other tools (shell commands and the like) are left out entirely.
 */
function keepClaudeRecord(record: ClaudeRecord): boolean {
  const content = Array.isArray(record.message?.content) ? record.message.content : [];
  const fileCall = content.some(
    (block: { type?: string; name?: string; input?: Record<string, unknown> }) =>
      block?.type === 'tool_use' &&
      FILE_TOOLS.has(block.name ?? '') &&
      inRoot(block.input?.file_path ?? block.input?.notebook_path),
  );
  const result = record.toolUseResult;
  return fileCall || inRoot(result?.filePath) || inRoot(result?.file?.filePath);
}

const lines: string[] = [];
for (const log of logs) {
  for (const raw of readFileSync(log, 'utf8').split('\n')) {
    if (!raw.trim()) continue;
    const record = JSON.parse(raw) as ClaudeRecord;
    if (agent === 'claude-code' && !keepClaudeRecord(record)) continue;
    lines.push(JSON.stringify(scrub(record, undefined)));
  }
}

const text = `${lines.join('\n')}\n`;
for (const marker of FORBIDDEN) {
  const hit = marker.exec(text);
  if (hit) {
    // Show only the key names before the hit, never the surrounding values.
    const keys = [...text.slice(Math.max(0, hit.index - 400), hit.index).matchAll(/"(\w+)":/g)];
    throw new AnonymiseError(
      `refusing to write ${out}: it still contains "${hit[0]}" (near keys ${keys
        .slice(-4)
        .map((k) => k[1])
        .join(', ')})`,
    );
  }
}
writeFileSync(out, text);
console.log(`${out}: ${lines.length} records`);
