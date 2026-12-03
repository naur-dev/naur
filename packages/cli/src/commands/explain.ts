// naur explain <region> (spec section 14): an AI explanation of one function, to read. AI
// layer only; it goes through the same privacy gate and audit log as every AI request.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { explainCode } from '@naur/ai';
import { dataDir as naurDataDir } from '@naur/core';
import type { Command } from 'commander';
import { aiContext, LANGUAGE_NAMES } from '../ai/context.ts';
import { currentPlatform } from '../config.ts';
import { drillOpen } from '../drill/lock.ts';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { gitUserEmail, type MeasuredRegion, measureRepo } from '../measure/index.ts';
import { readStore } from '../stores.ts';
import { type Globals, repoContext } from './context.ts';

/**
 * The region a user means: an ID or a unique ID prefix, "file:function" (file may be a suffix
 * of the path), or a function name that only one region has.
 */
export function findRegion(regions: readonly MeasuredRegion[], query: string): MeasuredRegion {
  const q = query.trim();
  const byId = regions.filter((r) => r.id === q || (q.length >= 6 && r.id.startsWith(q)));
  if (byId.length === 1) return byId[0] as MeasuredRegion;
  const colon = q.lastIndexOf(':');
  const [file, name] =
    colon > 0 ? [q.slice(0, colon).replace(/\\/g, '/'), q.slice(colon + 1)] : ['', q];
  const matches = regions.filter(
    (r) =>
      (r.name === name || r.qualifiedName === name) &&
      (file === '' || r.file === file || r.file.endsWith(`/${file}`)),
  );
  if (matches.length === 1) return matches[0] as MeasuredRegion;
  if (matches.length > 1) {
    const list = matches
      .slice(0, 5)
      .map((r) => `${r.file}:${r.qualifiedName}`)
      .join(', ');
    throw new CliError(
      `"${q}" matches ${matches.length} functions (${list}). Use file:function or an ID.`,
    );
  }
  throw new CliError(
    `No function matches "${q}". Use an ID from naur status --json, file:function, or a name.`,
  );
}

export function registerExplainCommand(program: Command, io: CliIo): void {
  program
    .command('explain <region>')
    .description('an AI explanation of one function (needs the AI layer)')
    .action(async (query: string, _options: unknown, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const { git, config, now, dataDir, env } = await repoContext(io, globals);
      if (!config.ai.enabled) {
        throw new CliError(
          'naur explain needs the AI layer, which is off. Turn it on with: ' +
            'naur config set ai.enabled true and naur config set ai.send_code true. ' +
            'See naur doctor --ai for the AI tools found on this machine.',
        );
      }
      // An explanation would help with an open drill (section 10.6).
      if (await drillOpen(naurDataDir({ ...currentPlatform(), env }))) {
        throw new CliError(
          'A naur drill is open. naur explain waits until it ends, so the drill measures what you understand.',
        );
      }
      const [cards, userEmail] = await Promise.all([
        readStore(dataDir, 'cards'),
        gitUserEmail(git),
      ]);
      const measurement = await measureRepo({ git, config, now, cards: cards.records, userEmail });
      const region = findRegion(measurement.regions, query);
      const source = await readFile(join(git.root, region.file), 'utf8');
      const code = source
        .split(/\r?\n/)
        .slice(region.startLine - 1, region.endLine)
        .join('\n');
      const ai = await aiContext({ config, env, dataDir, io, now: () => new Date() });
      if (!ai) throw new CliError('The AI layer is off.');
      const explanation = await explainCode(ai.ask, {
        language: LANGUAGE_NAMES[region.lang],
        where: `${region.file} › ${region.qualifiedName}`,
        code,
      });
      if (globals.json) {
        io.stdout(
          `${JSON.stringify({
            region: {
              id: region.id,
              file: region.file,
              name: region.qualifiedName,
              startLine: region.startLine,
            },
            engine: ai.engine.id,
            explanation,
          })}\n`,
        );
        return;
      }
      io.stdout(
        `${region.file} › ${region.qualifiedName}  (lines ${region.startLine}–${region.endLine})\n\n`,
      );
      io.stdout(`${explanation}\n\n`);
      io.stdout(
        `Explained by ${ai.engine.label}. Drill it: naur drill --region ${region.id.slice(0, 10)}\n`,
      );
    });
}
