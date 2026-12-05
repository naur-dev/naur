// naur team share / naur team view (spec sections 9.4, 14 and 15.6). Opt-in team coverage.
// share writes .naur/team/<member-id>.json, to commit: rounded recall per agent-written
// function, nothing else, under a random ID that cannot be worked back to a person. view shows
// team and two-person coverage per folder, or only the repository total while fewer than 3
// people have shared. Never anything per person.
import { TEAM_MIN_MEMBERS, type TeamView, teamFileFor, teamView } from '@naur/core';
import type { Command } from 'commander';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { gather, memberId, readTeamFiles, TEAM_DIR, writeNaurFile } from '../report-data.ts';
import { type Globals, isUnder, repoRelativePath } from './context.ts';

const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);

export function renderTeamView(view: TeamView, path: string): string {
  const out = [`naur team view${path ? ` (${path})` : ''}`, ''];
  out.push(`  People who shared        ${view.members}`);
  out.push(
    `  Team coverage            ${pct(view.total.team)}   understood by at least one person`,
  );
  out.push(`  Two-person coverage      ${pct(view.total.twoPerson)}   understood by at least two`);
  if (!view.byDirectoryShown) {
    out.push(
      '',
      `  Folders are shown once ${TEAM_MIN_MEMBERS} people have shared, so no one can be singled out.`,
    );
  } else if (view.directories.length > 0) {
    const width = Math.max(6, ...view.directories.map((d) => d.path.length));
    out.push('', `  ${'Folder'.padEnd(width)}  Team  Two-person`);
    for (const d of view.directories) {
      out.push(
        `  ${d.path.padEnd(width)}  ${pct(d.team).padStart(4)}  ${pct(d.twoPerson).padStart(10)}`,
      );
    }
  }
  return `${out.join('\n')}\n`;
}

export function registerTeamCommands(program: Command, io: CliIo): void {
  const team = program.command('team').description('opt-in team coverage (team share, team view)');

  team
    .command('share')
    .description(`write your aggregate file to ${TEAM_DIR}/ to commit and share`)
    .option('--yes', 'do not ask before writing')
    .action(async (options: { yes?: boolean }, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const g = await gather(io, globals);
      const member = await memberId(g.context.dataDir);
      const file = teamFileFor(member, g.regions);
      const rel = `${TEAM_DIR}/${member}.json`;
      if (!options.yes) {
        if (!io.interactive || !io.prompt) {
          throw new CliError(
            `naur team share writes ${rel}. Run it in a terminal to confirm, or add --yes.`,
          );
        }
        io.stderr(
          `naur team share writes ${rel}: your recall of ${Object.keys(file.regions).length} agent-written ` +
            'functions, rounded to 0.1, to commit for your team.\n' +
            'It holds no name, email, answers or times, and its name is random. But git will show ' +
            'who committed it, and so who it belongs to.\n',
        );
        const answer = (await io.prompt('  Continue? [y/N] ')).trim().toLowerCase();
        if (answer !== 'y' && answer !== 'yes') {
          io.stderr('naur: nothing written.\n');
          return;
        }
      }
      await writeNaurFile({
        root: g.context.git.root,
        cwd: io.cwd,
        out: undefined,
        fallback: rel,
        data: `${JSON.stringify(file, null, 2)}\n`,
      });
      if (globals.json) {
        io.stdout(`${JSON.stringify({ path: rel, regions: Object.keys(file.regions).length })}\n`);
      } else if (!globals.quiet) io.stdout(`Wrote ${rel}. Commit it to share it with your team.\n`);
    });

  team
    .command('view')
    .description('team and two-person coverage by folder')
    .option('--path <dir>', 'only this folder (once 3 people have shared)')
    .action(async (options: { path?: string }, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const g = await gather(io, globals);
      const root = g.context.git.root;
      const path = options.path ? await repoRelativePath(root, io.cwd, options.path) : '';
      const { files } = await readTeamFiles(g.context.git, g.userEmail, (m) =>
        io.stderr(`naur: ${m}\n`),
      );
      // Below 3 people only the repository total may be shown: a folder or a file would show
      // one person's numbers (section 15.6).
      if (path && files.length < TEAM_MIN_MEMBERS) {
        throw new CliError(
          `--path needs team files from at least ${TEAM_MIN_MEMBERS} people (${files.length} so far), ` +
            'so no one can be singled out. Run naur team view for the repository total.',
        );
      }
      const view = teamView(
        g.regions.filter((r) => isUnder(r.file, path)),
        files,
      );
      if (globals.json) io.stdout(`${JSON.stringify({ path: path || null, ...view }, null, 2)}\n`);
      else if (!globals.quiet) io.stdout(renderTeamView(view, path));
    });
}
