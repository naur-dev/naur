// naur badge (spec sections 14 and 15.4): writes .naur/badge.json, a shields.io endpoint badge
// to commit. Metrics: self (your understanding), team (the team's, 3 members or more),
// agent-share (how much an agent wrote: no personal data), team-or-self (team when there is
// one, else self). The default comes from [badge].metric: agent-share, so nothing personal
// is committed unless you choose a metric that shows your own understanding.
import { teamView } from '@naur/core';
import { type BadgeMetric, badgeFor, badgeMarkdown } from '@naur/report';
import type { Command } from 'commander';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { gather, readTeamFiles, writeNaurFile } from '../report-data.ts';
import type { Globals } from './context.ts';

export const BADGE_FILE = '.naur/badge.json';
const METRICS = ['self', 'team', 'agent-share', 'team-or-self'] as const;
type Metric = (typeof METRICS)[number];

export function registerBadgeCommand(program: Command, io: CliIo): void {
  program
    .command('badge')
    .description(`update ${BADGE_FILE}, a README badge (shields.io)`)
    .option('--metric <m>', `${METRICS.join(', ')} (default: [badge].metric)`)
    .action(async (options: { metric?: string }, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      if (options.metric !== undefined && !METRICS.includes(options.metric as Metric)) {
        throw new CliError(`--metric ${options.metric} is not one of ${METRICS.join(', ')}.`);
      }
      const g = await gather(io, globals);
      const wanted = (options.metric ?? g.context.config.badge.metric) as Metric;
      const root = g.context.git.root;
      let metric: BadgeMetric;
      let value: number | null;
      if (wanted === 'agent-share') {
        metric = 'agent-share';
        value =
          g.status.regions.agent + g.status.regions.mixed + g.status.regions.human > 0
            ? g.status.agentShare
            : null;
      } else {
        const files =
          wanted === 'self'
            ? []
            : (await readTeamFiles(g.context.git, g.userEmail, (m) => io.stderr(`naur: ${m}\n`)))
                .files;
        const team = files.length > 0 ? teamView(g.regions, files) : undefined;
        if (wanted === 'team' && !team?.byDirectoryShown) {
          throw new CliError(
            `A team badge needs team files from at least 3 members (${team?.members ?? 0} so far). ` +
              'Each member runs naur team share; or use --metric self.',
          );
        }
        if (team?.byDirectoryShown) {
          metric = 'team';
          value = team.total.team;
        } else {
          metric = 'self';
          value = g.status.coverage;
        }
      }
      const badge = badgeFor(metric, value);
      await writeNaurFile({
        root,
        cwd: io.cwd,
        out: undefined,
        fallback: BADGE_FILE,
        data: `${JSON.stringify(badge, null, 2)}\n`,
      });
      if (globals.json) {
        io.stdout(`${JSON.stringify({ path: BADGE_FILE, metric, badge })}\n`);
        return;
      }
      if (globals.quiet) return;
      io.stdout(`Wrote ${BADGE_FILE}: ${badge.label} ${badge.message} (${badge.color}).\n`);
      if (metric === 'self') {
        io.stdout(
          'This badge shows your own understanding: commit it only if you want to share it.\n',
        );
      }
      io.stdout(
        g.github
          ? `\nCommit it, then add this line to your README:\n\n${badgeMarkdown(g.github.owner, g.github.repo, badge.label)}\n`
          : '\nCommit it, then point https://img.shields.io/endpoint?url=<raw URL of .naur/badge.json> at it from your README.\n',
      );
    });
}
