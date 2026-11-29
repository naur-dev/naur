import { z } from 'zod';
import type { AgentId } from './types.ts';

/** Every agent naur knows (spec section 5.3), in a fixed order. */
export const AGENT_IDS = [
  'claude-code',
  'codex',
  'cursor',
  'gemini-cli',
  'opencode',
  'copilot',
  'devin',
  'jules',
  'unknown-agent',
] as const satisfies readonly AgentId[];

export const AgentIdSchema = z.enum(AGENT_IDS);

/** True if the string is a known agent ID. */
export function isAgentId(value: string): value is AgentId {
  return (AGENT_IDS as readonly string[]).includes(value);
}
