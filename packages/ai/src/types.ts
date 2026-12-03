// The AI layer's one small interface (spec section 17): every engine, an HTTP API or an AI
// command-line tool installed on the machine, answers a request with text. naur never needs a
// provider SDK.
import type { AiEngineId } from '@naur/core';

/** What a request is for: logged in the audit log (section 17), never its content. */
export type AiPurpose = 'explain-rubric' | 'explain-grade' | 'hint' | 'why' | 'explain';

export interface AiRequest {
  purpose: AiPurpose;
  /** Instructions for the model. */
  system: string;
  /** The question, with the code it is about. */
  prompt: string;
  /** True when the answer must be one JSON object. */
  json: boolean;
}

export interface AiResponse {
  text: string;
  /** The model that answered, when the engine says. */
  model: string;
}

export interface AiEngine {
  id: AiEngineId;
  /** "api": an HTTP service; "local": Ollama on this machine; "cli": an installed AI tool. */
  kind: 'api' | 'local' | 'cli';
  /** A name for people: "Claude Code (CLI)", "Anthropic API". */
  label: string;
  /** The model asked for, or "" for the engine's default. */
  model: string;
  /**
   * True for an AI tool that saves each prompt in a session history on disk (no documented
   * way to stop it). naur then never sends it a planted bug (CLAUDE.md rule 2).
   */
  keepsPrompts?: boolean;
  /** Where requests go, for the consent question and naur doctor --ai: a host, or "local". */
  destination?: string;
  complete(request: AiRequest, signal?: AbortSignal): Promise<AiResponse>;
}

/** An AI request that failed, with a message that says what to do. */
export class AiError extends Error {
  override readonly name: string = 'AiError';
}

/** The AI layer is off ([ai].enabled = false): nothing was sent. */
export class AiDisabledError extends AiError {
  override readonly name = 'AiDisabledError';
}

export const ENGINE_LABELS: Record<AiEngineId, string> = {
  anthropic: 'Anthropic API',
  openai: 'OpenAI API',
  'openai-compatible': 'OpenAI-compatible API',
  ollama: 'Ollama (local)',
  'claude-code': 'Claude Code (CLI)',
  codex: 'Codex (CLI)',
  'gemini-cli': 'Gemini CLI',
  opencode: 'OpenCode (CLI)',
  'copilot-cli': 'GitHub Copilot CLI',
};
