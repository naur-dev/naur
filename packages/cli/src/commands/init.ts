// naur init: detect languages, test commands and agent logs; write .naur/config.toml; add the
// cache folder to .gitignore (spec section 14). Nothing is written before the user confirms
// (CLAUDE.md rule 1): --yes confirms up front; without a terminal and without --yes, exit 2.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { adaptersFor, type GitRunner, lsFiles } from '@naur/attribution';
import {
  AGENT_IDS,
  type AgentId,
  CONFIG_SCHEMA_VERSION,
  ConfigSchema,
  type LangId,
  type NaurConfig,
  stringifyConfig,
} from '@naur/core';
import type { Command } from 'commander';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { LANGUAGES, languageOf } from '../measure/languages.ts';
import { type Globals, openRepo } from './context.ts';

export const CONFIG_FILE = '.naur/config.toml';
export const CACHE_IGNORE = '.naur/cache/';

/** True if .gitignore text already ignores naur's cache folder. */
export function ignoresCache(gitignore: string): boolean {
  return gitignore
    .split(/\r?\n/)
    .map((line) => line.trim())
    .some((line) =>
      ['.naur/cache', '.naur/cache/', '/.naur/cache', '/.naur/cache/', '.naur/cache/**'].includes(
        line,
      ),
    );
}

/**
 * True if git already ignores the cache folder through any rule: the root or a parent
 * .gitignore (".naur/", "/.naur/cache"…), .git/info/exclude or the global excludes file.
 * The folder itself is checked, without a trailing slash, so naur's own
 * .naur/cache/.gitignore (which ignores only what is inside) does not count.
 */
export async function gitIgnoresCache(git: GitRunner): Promise<boolean> {
  const { exitCode } = await git.run(['check-ignore', '-q', '.naur/cache'], {
    allowExitCodes: [1],
  });
  return exitCode === 0;
}

/** .gitignore text with the cache folder added (unchanged if already ignored). */
export function withCacheIgnored(gitignore: string): string {
  if (ignoresCache(gitignore)) return gitignore;
  const eol = gitignore.includes('\r\n') ? '\r\n' : '\n';
  const prefix = gitignore === '' || gitignore.endsWith('\n') ? gitignore : `${gitignore}${eol}`;
  return `${prefix}# naur caches (regenerated as needed)${eol}${CACHE_IGNORE}${eol}`;
}

export interface Detection {
  languages: LangId[];
  /** Detected test command per language, as a display string. */
  testCommands: { lang: LangId; command: string | null }[];
  /** Agents whose logs or stores for this repository were found, with how many. */
  agentLogs: { agent: AgentId; logs: number }[];
}

export async function detect(root: string, files: readonly string[]): Promise<Detection> {
  const all = Object.keys(LANGUAGES) as LangId[];
  const found = new Set<LangId>();
  for (const file of files) {
    if (file.startsWith('.naur/')) continue;
    const lang = languageOf(file, all);
    if (lang) found.add(lang);
  }
  const languages = all.filter((l) => found.has(l));
  const testCommands = await Promise.all(
    languages.map(async (lang) => {
      const command = await LANGUAGES[lang].plugin.detectTestCommand(root);
      return { lang, command: command ? command.argv.join(' ') : null };
    }),
  );
  const agentLogs: Detection['agentLogs'] = [];
  for (const adapter of adaptersFor(AGENT_IDS.filter((a) => a !== 'unknown-agent'))) {
    const logs = await adapter.locate(root).catch(() => []);
    if (logs.length > 0) agentLogs.push({ agent: adapter.id, logs: logs.length });
  }
  return { languages, testCommands, agentLogs };
}

/** The config init writes: defaults, with [scan].languages set to the languages found. */
export function initialConfig(detection: Detection): NaurConfig {
  return ConfigSchema.parse({
    schema_version: CONFIG_SCHEMA_VERSION,
    ...(detection.languages.length > 0 ? { scan: { languages: detection.languages } } : {}),
  });
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

interface InitOptions {
  yes?: boolean;
}

export function registerInitCommand(program: Command, io: CliIo): void {
  program
    .command('init')
    .description('detect languages, tests and agent logs; write .naur/config.toml')
    .option('--yes', 'do not ask for confirmation')
    .action(async (options: InitOptions, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const git = await openRepo(io, globals.repo);
      const root = git.root;
      const detection = await detect(root, await lsFiles(git));
      const existingConfig = await readText(join(root, CONFIG_FILE));
      const gitignore = (await readText(join(root, '.gitignore'))) ?? '';
      const writeConfig = existingConfig === undefined;
      const updateIgnore = !(await gitIgnoresCache(git)) && !ignoresCache(gitignore);
      const plan = {
        languages: detection.languages,
        testCommands: detection.testCommands,
        agentLogs: detection.agentLogs,
        writes: [...(writeConfig ? [CONFIG_FILE] : []), ...(updateIgnore ? ['.gitignore'] : [])],
      };

      const say = (text: string) => {
        if (!globals.json && !globals.quiet) io.stdout(text);
      };
      say(`naur init  ${root}\n\n`);
      say(
        `  Languages     ${detection.languages.length > 0 ? detection.languages.join(', ') : 'none found (all enabled)'}\n`,
      );
      for (const t of detection.testCommands) {
        say(
          `  Tests (${t.lang})${' '.repeat(Math.max(1, 7 - t.lang.length))}${t.command ?? 'not detected; set [tests].command'}\n`,
        );
      }
      say(
        `  Agent logs    ${
          detection.agentLogs.length > 0
            ? detection.agentLogs.map((a) => `${a.agent} (${a.logs})`).join(', ')
            : 'none found; trailers, bot authors and naur mark still work'
        }\n\n`,
      );
      if (plan.writes.length === 0) {
        say(
          `  ${CONFIG_FILE} exists and .gitignore already ignores ${CACHE_IGNORE}. Nothing to do.\n`,
        );
        if (globals.json) io.stdout(`${JSON.stringify({ ...plan, written: [] }, null, 2)}\n`);
        return;
      }
      if (!writeConfig) say(`  ${CONFIG_FILE} exists and is kept as it is.\n`);
      say(
        `  naur will write: ${plan.writes
          .map((w) => (w === '.gitignore' ? `.gitignore (add ${CACHE_IGNORE})` : w))
          .join(', ')}\n`,
      );

      if (!options.yes) {
        if (!io.interactive || !io.prompt) {
          throw new CliError(
            'naur init needs confirmation before writing files. Run it in a terminal, or pass --yes.',
          );
        }
        const answer = (await io.prompt('  Continue? [y/N] ')).trim().toLowerCase();
        if (answer !== 'y' && answer !== 'yes') {
          say('  Nothing written.\n');
          if (globals.json) io.stdout(`${JSON.stringify({ ...plan, written: [] }, null, 2)}\n`);
          return;
        }
      }

      if (writeConfig) {
        await mkdir(join(root, '.naur'), { recursive: true });
        await writeFile(join(root, CONFIG_FILE), stringifyConfig(initialConfig(detection)), 'utf8');
      }
      if (updateIgnore)
        await writeFile(join(root, '.gitignore'), withCacheIgnored(gitignore), 'utf8');
      say(`  Done. Run "naur status" to see your understanding coverage.\n`);
      if (globals.json)
        io.stdout(`${JSON.stringify({ ...plan, written: plan.writes }, null, 2)}\n`);
    });
}
