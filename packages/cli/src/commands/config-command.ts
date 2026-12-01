// naur config get|set: read or change .naur/config.toml (spec sections 12.2 and 14). Keys are
// dotted TOML names, for example scan.min_region_loc or drills.mix.spot_bug. set validates the
// whole file before writing it, and writes only .naur/config.toml.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConfigError,
  DEFAULT_CONFIG,
  type NaurConfig,
  parseConfig,
  stringifyConfig,
} from '@naur/core';
import type { Command } from 'commander';
import { stringify as stringifyToml } from 'smol-toml';
import { loadConfig } from '../config.ts';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { type Globals, openRepo } from './context.ts';
import { CONFIG_FILE } from './init.ts';

type Tree = { [key: string]: unknown };
const isTree = (value: unknown): value is Tree =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every settable key (the leaves of the configuration), sorted. */
export function configKeys(
  config: Tree = DEFAULT_CONFIG as unknown as Tree,
  prefix = '',
): string[] {
  return Object.entries(config)
    .flatMap(([key, value]) =>
      isTree(value) ? configKeys(value, `${prefix}${key}.`) : [`${prefix}${key}`],
    )
    .filter((key) => key !== 'schema_version')
    .sort();
}

function lookup(config: Tree, key: string): unknown {
  let node: unknown = config;
  for (const part of key.split('.')) {
    // Own keys only: "constructor" or "toString" are not settings.
    if (!isTree(node) || !Object.hasOwn(node, part)) return undefined;
    node = node[part];
  }
  return node;
}

function unknownKey(key: string): CliError {
  return new CliError(`Unknown setting "${key}". Settings: ${configKeys().join(', ')}.`);
}

/** The value for a key: JSON (numbers, booleans, arrays, quoted strings), a comma list for array settings, or text. */
export function parseValue(text: string, current: unknown): unknown {
  try {
    return JSON.parse(text);
  } catch {
    if (Array.isArray(current)) {
      return text
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return text;
  }
}

/** A copy of the configuration with one setting changed, validated. */
export function setConfigValue(config: NaurConfig, key: string, text: string): NaurConfig {
  if (!configKeys().includes(key)) throw unknownKey(key);
  const copy = structuredClone(config) as unknown as Tree;
  const parts = key.split('.');
  let node = copy;
  for (const part of parts.slice(0, -1)) node = node[part] as Tree;
  const last = parts.at(-1) as string;
  node[last] = parseValue(text, node[last]);
  try {
    return parseConfig(stringifyToml(copy), CONFIG_FILE);
  } catch (error) {
    if (error instanceof ConfigError) {
      throw new CliError(`Cannot set ${key} to ${text}: ${error.message}`);
    }
    throw error;
  }
}

function display(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function registerConfigCommands(program: Command, io: CliIo): void {
  const config = program
    .command('config')
    .description('read or change settings in .naur/config.toml');

  config
    .command('get')
    .description('print a setting, or every setting without a key')
    .argument('[key]', 'dotted setting name, for example scan.min_region_loc')
    .action(async (key: string | undefined, _options: unknown, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const git = await openRepo(io, globals.repo);
      const current = await loadConfig(git.root);
      if (key === undefined) {
        io.stdout(
          globals.json ? `${JSON.stringify(current, null, 2)}\n` : stringifyConfig(current),
        );
        return;
      }
      const value = lookup(current as unknown as Tree, key);
      if (value === undefined || isTree(value)) {
        if (isTree(value)) {
          io.stdout(
            globals.json ? `${JSON.stringify(value, null, 2)}\n` : `${stringifyToml(value)}\n`,
          );
          return;
        }
        throw unknownKey(key);
      }
      io.stdout(globals.json ? `${JSON.stringify(value)}\n` : `${display(value)}\n`);
    });

  config
    .command('set')
    .description('change a setting (the file is rewritten; comments are not kept)')
    .argument('<key>', 'dotted setting name, for example scan.min_region_loc')
    .argument('<value>', 'new value: a number, true/false, text, or a JSON or comma-separated list')
    .action(async (key: string, value: string, _options: unknown, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const git = await openRepo(io, globals.repo);
      const updated = setConfigValue(await loadConfig(git.root), key, value);
      await mkdir(join(git.root, '.naur'), { recursive: true });
      await writeFile(join(git.root, CONFIG_FILE), stringifyConfig(updated), 'utf8');
      const result = lookup(updated as unknown as Tree, key);
      if (globals.json) io.stdout(`${JSON.stringify({ key, value: result })}\n`);
      else if (!globals.quiet) io.stdout(`Set ${key} = ${display(result)} in ${CONFIG_FILE}.\n`);
    });
}
