// The agent log adapters naur ships, chosen by config [attribution].agents.
import type { AgentAdapter, AgentId } from '@naur/core';
import { claudeCodeAdapter } from './claude-code.ts';
import { codexAdapter } from './codex.ts';
import { copilotCliAdapter } from './copilot-cli.ts';
import { cursorAdapter } from './cursor.ts';
import { opencodeAdapter } from './opencode.ts';

/** The adapters naur ships. Gemini CLI has none yet (see PROGRESS.md, Phase 5). */
const FACTORIES: Partial<Record<AgentId, () => AgentAdapter>> = {
  'claude-code': () => claudeCodeAdapter(),
  codex: () => codexAdapter(),
  copilot: () => copilotCliAdapter(),
  cursor: () => cursorAdapter(),
  opencode: () => opencodeAdapter(),
};

/** The adapters for the configured agents that have one, in config order. */
export function adaptersFor(agents: readonly AgentId[]): AgentAdapter[] {
  return [...new Set(agents)].flatMap((agent) => {
    const factory = FACTORIES[agent];
    return factory ? [factory()] : [];
  });
}
