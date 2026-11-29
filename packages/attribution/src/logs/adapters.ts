// The agent log adapters naur ships, chosen by config [attribution].agents.
import type { AgentAdapter, AgentId } from '@naur/core';
import { claudeCodeAdapter } from './claude-code.ts';
import { codexAdapter } from './codex.ts';

/** Adapters built so far (Phase 4). Cursor, Gemini CLI, OpenCode and Copilot CLI follow in Phase 5. */
const FACTORIES: Partial<Record<AgentId, () => AgentAdapter>> = {
  'claude-code': () => claudeCodeAdapter(),
  codex: () => codexAdapter(),
};

/** The adapters for the configured agents that have one, in config order. */
export function adaptersFor(agents: readonly AgentId[]): AgentAdapter[] {
  return [...new Set(agents)].flatMap((agent) => {
    const factory = FACTORIES[agent];
    return factory ? [factory()] : [];
  });
}
