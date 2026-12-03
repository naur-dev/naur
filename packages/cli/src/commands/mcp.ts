// naur mcp (Phase 10): runs naur as an MCP server on stdio, so AI agents can use it with their own
// model. Configure it in an agent as a stdio server with the command "naur mcp" (or
// "npx naur-cli mcp"), started in the repository. stdout carries only MCP messages; anything
// else goes to stderr.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir as naurDataDir } from '@naur/core';
import type { Command } from 'commander';
import { currentPlatform } from '../config.ts';
import { drillOpen } from '../drill/lock.ts';
import type { CliIo } from '../io.ts';
import { type McpBackend, type McpRegion, NaurMcpServer, serveStdio } from '../mcp/server.ts';
import { gitUserEmail, type MeasuredRegion, measureRepo } from '../measure/index.ts';
import { appendRecord, readStore } from '../stores.ts';
import { type Globals, repoContext } from './context.ts';
import { findRegion } from './explain.ts';
import { buildStatusReport } from './status.ts';

/** How long one measurement is reused between tool calls. */
const MEASURE_TTL_MS = 30_000;

export function registerMcpCommand(program: Command, io: CliIo): void {
  program
    .command('mcp')
    .description('run naur as an MCP server on stdio, for AI agents (Claude Code, Codex, Cursor…)')
    .action(async (_options: unknown, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const { git, config, now, dataDir, env } = await repoContext(io, globals);
      const lockDir = naurDataDir({ ...currentPlatform(), env });
      const started = Date.now();
      // NAUR_NOW fixes where the clock starts (tests); it then moves with real time.
      const clock = () => new Date(now.getTime() + (Date.now() - started));
      let cached:
        | { at: number; regions: MeasuredRegion[]; files: { source: number; test: number } }
        | undefined;
      const measure = async () => {
        if (cached && Date.now() - cached.at < MEASURE_TTL_MS) return cached;
        const [cards, userEmail] = await Promise.all([
          readStore(dataDir, 'cards'),
          gitUserEmail(git),
        ]);
        const m = await measureRepo({
          git,
          config,
          now: clock(),
          cards: cards.records,
          userEmail,
        });
        cached = { at: Date.now(), regions: m.regions, files: m.files };
        return cached;
      };
      const backend: McpBackend = {
        drillOpen: () => drillOpen(lockDir),
        async status() {
          const [m, sessions, snapshots] = await Promise.all([
            measure(),
            readStore(dataDir, 'sessions'),
            readStore(dataDir, 'coverage'),
          ]);
          const report = buildStatusReport({
            regions: m.regions,
            path: '',
            now: clock(),
            sessions: sessions.records,
            snapshots: snapshots.records,
            files: m.files,
          });
          return { ...report, howToImprove: 'The user runs `naur drill` in their own terminal.' };
        },
        regions: async () => (await measure()).regions as McpRegion[],
        reviews: async () => (await readStore(dataDir, 'reviews')).records,
        async code(region) {
          const source = await readFile(join(git.root, region.file), 'utf8');
          return source.split(/\r?\n/).slice(region.startLine - 1, region.endLine);
        },
        findRegion: (regions, query) => findRegion(regions as MeasuredRegion[], query),
        saveCard: async (card) => {
          await appendRecord(dataDir, 'cards', card);
          cached = undefined;
        },
        saveReview: (review) => appendRecord(dataDir, 'reviews', review),
        now: clock,
        desiredRetention: config.scheduler.desired_retention,
        newPerDay: config.drills.new_per_day,
      };
      await serveStdio(new NaurMcpServer(backend), io.input ?? process.stdin, (line) =>
        io.stdout(`${line}\n`),
      );
    });
}
