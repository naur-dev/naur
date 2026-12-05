// Which AI engines this machine can use (Phase 10): installed AI CLIs, API keys in the
// environment, and Ollama. Finding a CLI only looks at files; nothing is run or sent.
import { access, constants, stat } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { AI_CLI_ENGINES, type AiEngineId, type NaurConfig } from '@naur/core';
import {
  anthropicEngine,
  type Fetch,
  OLLAMA_DEFAULT_URL,
  ollamaEngine,
  ollamaModels,
  openAiEngine,
} from './api.ts';
import { CLI_BINARIES, type CliEngineId, cliEngine } from './cli.ts';
import { type AiEngine, AiError, ENGINE_LABELS } from './types.ts';

export interface DetectedEngine {
  id: AiEngineId;
  label: string;
  available: boolean;
  /** Where a CLI was found, or where the key comes from. */
  where?: string;
  /** Why it is not available, or a note (Ollama's models). */
  note?: string;
}

export interface PlatformEnv {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
}

/** Folders AI CLIs are often installed in, beyond PATH. */
export function extraDirs({ platform, env, home }: PlatformEnv): string[] {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
    const roaming = env.APPDATA || join(home, 'AppData', 'Roaming');
    return [
      join(roaming, 'npm'),
      join(local, 'pnpm'),
      join(local, 'Microsoft', 'WinGet', 'Links'),
      join(local, 'Programs', 'claude'),
      join(local, 'Programs', 'Ollama'),
      join(home, '.local', 'bin'),
      join(home, '.claude', 'local'),
      join(home, '.bun', 'bin'),
      join(home, '.opencode', 'bin'),
    ];
  }
  return [
    join(home, '.local', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.opencode', 'bin'),
    join(home, '.volta', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
}

async function isFile(path: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    if (platform !== 'win32') await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * VS Code puts a "copilot" launcher on PATH (bin/copilot-shim). It is not Copilot CLI: without
 * the CLI installed it only says how to install it.
 */
export function isVsCodeCopilotShim(path: string): boolean {
  return /[\\/]copilot-shim[\\/]copilot(\.exe)?$/i.test(path);
}

/** The first executable called `name` on PATH or in the usual folders. */
export async function findBinary(
  name: string,
  p: PlatformEnv,
  skip: (path: string) => boolean = () => false,
): Promise<string | undefined> {
  const dirs = [
    ...(p.env.PATH ?? p.env.Path ?? '').split(delimiter).filter(Boolean),
    ...extraDirs(p),
  ];
  const exts =
    p.platform === 'win32'
      ? ['.exe', '.cmd', '.bat', ...(p.env.PATHEXT ?? '').toLowerCase().split(';').filter(Boolean)]
      : [''];
  for (const dir of dirs) {
    for (const ext of [...new Set(exts)]) {
      const path = join(dir, name + ext);
      if (!skip(path) && (await isFile(path, p.platform))) return path;
    }
  }
  return undefined;
}

/**
 * Where each API engine's key comes from. A custom endpoint ([ai].base_url, which a committed
 * config file sets) only ever gets NAUR_AI_KEY: never the Anthropic or OpenAI key.
 */
const KEY_OF: Partial<Record<AiEngineId, string[]>> = {
  anthropic: ['ANTHROPIC_API_KEY', 'NAUR_AI_KEY'],
  openai: ['OPENAI_API_KEY', 'NAUR_AI_KEY'],
  'openai-compatible': ['NAUR_AI_KEY'],
};

/** The name of the variable a key comes from, never the key. */
export function keyVariable(
  id: AiEngineId,
  env: Record<string, string | undefined>,
): string | undefined {
  return (KEY_OF[id] ?? []).find((name) => (env[name] ?? '').trim() !== '');
}

/**
 * The order "auto" tries: the most private first (local, then the tools you use, then APIs).
 * Among the tools, those that run with no tools at all come first; Codex's read-only sandbox
 * can still run read commands, so it comes last. A custom endpoint (openai-compatible) is
 * never chosen automatically: its URL comes from a file anyone can commit.
 */
export const AUTO_ORDER: readonly AiEngineId[] = [
  'ollama',
  'claude-code',
  'copilot-cli',
  'gemini-cli',
  'opencode',
  'codex',
  'anthropic',
  'openai',
];

/**
 * Every engine and whether it can be used here. Ollama is asked over localhost only when
 * `probeOllama` is true (the AI layer is on, or the user ran naur doctor --ai): otherwise naur
 * makes no network request at all (section 13, rule 1).
 */
export async function detectEngines(
  config: NaurConfig['ai'],
  p: PlatformEnv,
  options: { probeOllama: boolean; fetch?: Fetch } = { probeOllama: false },
): Promise<DetectedEngine[]> {
  const out: DetectedEngine[] = [];
  for (const id of AI_CLI_ENGINES) {
    const configured = config.cli_paths[id];
    const binary = CLI_BINARIES[id as CliEngineId];
    const where = configured ?? (await findBinary(binary, p, isVsCodeCopilotShim));
    if (!where && id === 'copilot-cli' && (await findBinary(binary, p))) {
      // Only VS Code's launcher: Copilot CLI itself is not installed.
      out.push({
        id,
        label: ENGINE_LABELS[id],
        available: false,
        note: "only VS Code's copilot launcher; install Copilot CLI: npm install -g @github/copilot",
      });
      continue;
    }
    out.push({
      id,
      label: ENGINE_LABELS[id],
      available: where !== undefined,
      ...(where ? { where } : { note: `${CLI_BINARIES[id as CliEngineId]} not found` }),
    });
  }
  for (const id of ['anthropic', 'openai', 'openai-compatible'] as const) {
    const variable = keyVariable(id, p.env);
    if (id === 'openai-compatible') {
      // A custom endpoint: usable with its URL; its key (NAUR_AI_KEY) is optional.
      out.push({
        id,
        label: ENGINE_LABELS[id],
        available: config.base_url !== '',
        ...(config.base_url
          ? { where: config.base_url, ...(variable ? { note: `key from $${variable}` } : {}) }
          : { note: 'needs [ai].base_url' }),
      });
      continue;
    }
    out.push({
      id,
      label: ENGINE_LABELS[id],
      available: variable !== undefined,
      ...(variable ? { where: `$${variable}` } : { note: `no ${(KEY_OF[id] ?? []).join(' or ')}` }),
    });
  }
  const ollamaUrl =
    config.provider === 'ollama' && config.base_url ? config.base_url : OLLAMA_DEFAULT_URL;
  // Asked only when it could be used: AI on, and the provider is auto or ollama.
  const mayUseOllama = config.provider === 'auto' || config.provider === 'ollama';
  if (options.probeOllama && !mayUseOllama) {
    out.push({
      id: 'ollama',
      label: ENGINE_LABELS.ollama,
      available: false,
      note: `not checked (provider is ${config.provider})`,
    });
  } else if (options.probeOllama) {
    const models = await ollamaModels(ollamaUrl, options.fetch);
    out.push({
      id: 'ollama',
      label: ENGINE_LABELS.ollama,
      available: models !== undefined && models.length > 0,
      where: ollamaUrl,
      note:
        models === undefined
          ? 'not running'
          : models.length === 0
            ? 'no models (ollama pull <model>)'
            : `models: ${models.slice(0, 4).join(', ')}`,
    });
  } else {
    out.push({
      id: 'ollama',
      label: ENGINE_LABELS.ollama,
      available: false,
      note: 'not checked (AI is off)',
    });
  }
  return out;
}

/**
 * The engine naur uses: the one [ai].provider names, or with "auto" the first available in
 * AUTO_ORDER. Throws an AiError that says what to set up when there is none.
 */
export async function chooseEngine(
  config: NaurConfig['ai'],
  detected: readonly DetectedEngine[],
  options: { env: Record<string, string | undefined>; fetch?: Fetch },
): Promise<AiEngine> {
  const byId = new Map(detected.map((d) => [d.id, d]));
  const wanted =
    config.provider === 'auto' ? AUTO_ORDER.find((id) => byId.get(id)?.available) : config.provider;
  if (!wanted) {
    throw new AiError(
      'No AI engine is available. Install an AI CLI (Claude Code, Codex, Gemini CLI, Copilot CLI, ' +
        'OpenCode), run Ollama, or set ANTHROPIC_API_KEY or OPENAI_API_KEY. See naur doctor --ai.',
    );
  }
  const found = byId.get(wanted);
  if (!found?.available) {
    throw new AiError(
      `${ENGINE_LABELS[wanted]} is not available here (${found?.note ?? 'not found'}).`,
    );
  }
  const timeoutMs = config.timeout_seconds * 1000;
  const fetchOption = options.fetch ? { fetch: options.fetch } : {};
  switch (wanted) {
    // [ai].base_url is used only by the custom endpoint and Ollama: an API key never goes to a
    // URL from a config file.
    case 'anthropic':
      return anthropicEngine({
        key: options.env[keyVariable('anthropic', options.env) as string] as string,
        model: config.model,
        ...fetchOption,
      });
    case 'openai':
      return openAiEngine({
        id: 'openai',
        key: options.env[keyVariable('openai', options.env) as string] ?? '',
        model: config.model,
        ...fetchOption,
      });
    case 'openai-compatible':
      return openAiEngine({
        id: 'openai-compatible',
        key: options.env[keyVariable('openai-compatible', options.env) as string] ?? '',
        model: config.model,
        baseUrl: config.base_url,
        ...fetchOption,
      });
    case 'ollama': {
      const listed = /models: ([^,]+)/.exec(found.note ?? '')?.[1];
      return ollamaEngine({
        model: config.model || listed || '',
        ...(found.where ? { baseUrl: found.where } : {}),
        ...fetchOption,
      });
    }
    default:
      return cliEngine({
        id: wanted,
        path: found.where as string,
        model: config.model,
        timeoutMs,
        env: { ...process.env, ...options.env },
      });
  }
}
