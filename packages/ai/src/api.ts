// HTTP engines (spec section 17): Anthropic, OpenAI, any OpenAI-compatible endpoint, and Ollama
// on this machine. Plain fetch, keys from environment variables only (section 13, rule 3).
import type { AiEngineId } from '@naur/core';
import { z } from 'zod';
import { type AiEngine, AiError, type AiRequest, type AiResponse, ENGINE_LABELS } from './types.ts';

export type Fetch = typeof fetch;

export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-5';
export const OLLAMA_DEFAULT_URL = 'http://localhost:11434';
const ANTHROPIC_URL = 'https://api.anthropic.com';
const OPENAI_URL = 'https://api.openai.com/v1';

/** The answer is at most this long: hints, grades and explanations are short. */
const MAX_TOKENS = 1024;

async function postJson(
  fetchImpl: Fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal | undefined,
  who: string,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    throw new AiError(`${who}: could not reach ${new URL(url).host} (${String(error)}).`);
  }
  const text = await response.text();
  if (!response.ok) {
    // The service's own message, without echoing anything we sent.
    const detail = text.slice(0, 300).replace(/\s+/g, ' ');
    throw new AiError(`${who} answered ${response.status}: ${detail}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new AiError(`${who} answered with something that is not JSON.`);
  }
}

const AnthropicReply = z.object({
  model: z.string().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

export function anthropicEngine(options: {
  key: string;
  model?: string;
  baseUrl?: string;
  fetch?: Fetch;
}): AiEngine {
  const model = options.model || ANTHROPIC_DEFAULT_MODEL;
  return {
    id: 'anthropic',
    kind: 'api',
    label: ENGINE_LABELS.anthropic,
    destination: new URL(options.baseUrl || ANTHROPIC_URL).host,
    model,
    async complete(request: AiRequest, signal?: AbortSignal): Promise<AiResponse> {
      const raw = await postJson(
        options.fetch ?? fetch,
        `${(options.baseUrl || ANTHROPIC_URL).replace(/\/$/, '')}/v1/messages`,
        { 'x-api-key': options.key, 'anthropic-version': '2023-06-01' },
        {
          model,
          max_tokens: MAX_TOKENS,
          system: request.system,
          messages: [{ role: 'user', content: request.prompt }],
        },
        signal,
        ENGINE_LABELS.anthropic,
      );
      const reply = AnthropicReply.safeParse(raw);
      if (!reply.success) throw new AiError('The Anthropic API answered in an unexpected shape.');
      const text = reply.data.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text ?? '')
        .join('');
      return { text, model: reply.data.model ?? model };
    },
  };
}

const OpenAiReply = z.object({
  model: z.string().optional(),
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
});

/** OpenAI, or any service with the same chat completions API (base_url). */
export function openAiEngine(options: {
  id: Extract<AiEngineId, 'openai' | 'openai-compatible'>;
  key: string;
  model: string;
  baseUrl?: string;
  fetch?: Fetch;
}): AiEngine {
  const label = ENGINE_LABELS[options.id];
  if (!options.model) {
    throw new AiError(`${label}: set [ai].model in .naur/config.toml to the model to use.`);
  }
  if (options.id === 'openai-compatible' && !options.baseUrl) {
    throw new AiError(`${label}: set [ai].base_url in .naur/config.toml to the service's URL.`);
  }
  return {
    id: options.id,
    kind: 'api',
    label,
    destination: new URL(options.baseUrl || OPENAI_URL).host,
    model: options.model,
    async complete(request: AiRequest, signal?: AbortSignal): Promise<AiResponse> {
      const raw = await postJson(
        options.fetch ?? fetch,
        `${(options.baseUrl || OPENAI_URL).replace(/\/$/, '')}/chat/completions`,
        options.key ? { authorization: `Bearer ${options.key}` } : {},
        {
          model: options.model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          ...(request.json ? { response_format: { type: 'json_object' } } : {}),
        },
        signal,
        label,
      );
      const reply = OpenAiReply.safeParse(raw);
      if (!reply.success) throw new AiError(`${label} answered in an unexpected shape.`);
      return {
        text: reply.data.choices[0]?.message.content ?? '',
        model: reply.data.model ?? options.model,
      };
    },
  };
}

const OllamaTags = z.object({ models: z.array(z.object({ name: z.string() })) });
const OllamaReply = z.object({
  model: z.string().optional(),
  message: z.object({ content: z.string() }),
});

/** The models installed in Ollama, or undefined when it does not answer. */
export async function ollamaModels(
  baseUrl = OLLAMA_DEFAULT_URL,
  fetchImpl: Fetch = fetch,
  timeoutMs = 1500,
): Promise<string[] | undefined> {
  try {
    const response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return undefined;
    const tags = OllamaTags.safeParse(await response.json());
    return tags.success ? tags.data.models.map((m) => m.name) : undefined;
  } catch {
    return undefined;
  }
}

/** Ollama: everything stays on this machine. */
export function ollamaEngine(options: {
  model: string;
  baseUrl?: string;
  fetch?: Fetch;
}): AiEngine {
  if (!options.model) {
    throw new AiError(
      'Ollama has no model installed. Run "ollama pull <model>", or set [ai].model.',
    );
  }
  // Ollama on another machine ([ai].base_url) is not local: code leaves this one.
  const host = new URL(options.baseUrl || OLLAMA_DEFAULT_URL).hostname;
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
  return {
    id: 'ollama',
    kind: local ? 'local' : 'api',
    destination: local ? 'this machine' : host,
    label: local ? ENGINE_LABELS.ollama : `Ollama at ${host}`,
    model: options.model,
    async complete(request: AiRequest, signal?: AbortSignal): Promise<AiResponse> {
      const raw = await postJson(
        options.fetch ?? fetch,
        `${(options.baseUrl || OLLAMA_DEFAULT_URL).replace(/\/$/, '')}/api/chat`,
        {},
        {
          model: options.model,
          stream: false,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          ...(request.json ? { format: 'json' } : {}),
        },
        signal,
        ENGINE_LABELS.ollama,
      );
      const reply = OllamaReply.safeParse(raw);
      if (!reply.success) throw new AiError('Ollama answered in an unexpected shape.');
      return { text: reply.data.message.content, model: reply.data.model ?? options.model };
    },
  };
}

/**
 * The first JSON object in a model's answer: some engines wrap it in prose or a ```json fence.
 * Strings are respected, so braces inside them do not count.
 */
export function extractJson(text: string): unknown {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  throw new AiError('The AI did not answer with the JSON object it was asked for.');
}
