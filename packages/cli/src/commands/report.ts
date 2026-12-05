// naur report (spec sections 14 and 15.3): the self-contained HTML report. It holds the user's
// own coverage, so by default it goes to .naur/cache/, which git ignores (rule 8).
import { spawn } from 'node:child_process';
import { relative } from 'node:path';
import { renderReport } from '@naur/report';
import type { Command } from 'commander';
import type { CliIo } from '../io.ts';
import { gather, readTeamFiles, reportData, writeNaurFile } from '../report-data.ts';
import type { Globals } from './context.ts';

export const REPORT_FILE = '.naur/cache/report.html';

/** The program that opens a file with the default app, and its arguments (no shell). */
export function openerFor(
  platform: NodeJS.Platform,
  path: string,
): { command: string; args: string[] } {
  if (platform === 'win32') return { command: 'explorer.exe', args: [path] };
  if (platform === 'darwin') return { command: 'open', args: [path] };
  return { command: 'xdg-open', args: [path] };
}

/** Opens a local file with the system's default program, without a shell. */
export function openWithSystem(
  path: string,
  start: typeof spawn = spawn,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const { command, args } = openerFor(platform, path);
  return new Promise((done, fail) => {
    const child = start(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', fail);
    child.on('spawn', () => {
      child.unref();
      done();
    });
  });
}

export function registerReportCommand(program: Command, io: CliIo): void {
  program
    .command('report')
    .description('write the HTML report: treemap, hotspots, history and team')
    .option('--out <file>', `where to write it (default: ${REPORT_FILE})`)
    .option('--open', 'open it in your browser')
    .action(async (options: { out?: string; open?: boolean }, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const g = await gather(io, globals);
      const team = await readTeamFiles(g.context.git, g.userEmail, (m) =>
        io.stderr(`naur: ${m}\n`),
      );
      const path = await writeNaurFile({
        root: g.context.git.root,
        cwd: io.cwd,
        out: options.out,
        fallback: REPORT_FILE,
        data: renderReport(reportData(g, team.files)),
      });
      if (globals.json) io.stdout(`${JSON.stringify({ path })}\n`);
      else if (!globals.quiet) {
        io.stdout(`Wrote ${relative(io.cwd, path) || path}. It loads nothing from the network.\n`);
      }
      if (options.open) await (io.open ?? openWithSystem)(path);
    });
}
