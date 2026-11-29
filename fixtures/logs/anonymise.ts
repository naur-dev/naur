// Turns real agent session logs (JSONL) into committed, anonymised fixtures (Phases 4 and 5).
//
//   node fixtures/logs/anonymise.ts <agent> <capture-repo-root> <out.jsonl> <log.jsonl>...
//
// Only records that mention the capture repository are kept (Claude Code), or whole logs
// (Codex rollouts, Copilot CLI events). In every kept record:
//   - the capture repository's path becomes "__REPO__" (tests substitute a real folder),
//   - IDs become stable fake IDs,
//   - every string value whose key is not on the agent's allow-list (scrub.ts) is replaced by
//     "[redacted]", so prompts, reasoning, instructions, account IDs and tool output never reach
//     the repository.
// The record structure (keys, nesting, arrays, numbers, booleans) is kept as captured.
// The script refuses to write output that still contains a personal marker.
import { readFileSync, writeFileSync } from 'node:fs';
import { AnonymiseError, createScrubber } from './scrub.ts';

const [agent, root, out, ...logs] = process.argv.slice(2);
if (!agent || !root || !out || logs.length === 0) {
  throw new AnonymiseError(
    'usage: anonymise.ts <agent> <capture-repo-root> <out.jsonl> <log.jsonl>...',
  );
}
const { scrub, inRoot, check } = createScrubber(agent, root);

const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Read']);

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
check(text, out);
writeFileSync(out, text);
console.log(`${out}: ${lines.length} records`);
