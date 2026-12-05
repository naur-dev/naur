// naur card (spec sections 14 and 15.5): the shareable card, an SVG at 1200×630, or a PNG with
// --png through @resvg/resvg-js. resvg is naur's one native dependency, optional and loaded
// only here (CLAUDE.md rule 7); without it, --png says how to add it and SVG still works.
import { relative } from 'node:path';
import { type CardTheme, renderCard } from '@naur/report';
import type { Command } from 'commander';
import { CliError } from '../errors.ts';
import type { CliIo } from '../io.ts';
import { gather, writeNaurFile } from '../report-data.ts';
import type { Globals } from './context.ts';

interface CardOptions {
  theme?: string;
  out?: string;
  png?: boolean;
  showHotspot?: boolean;
}

interface Resvg {
  Resvg: new (
    svg: string,
    options?: { fitTo?: { mode: 'width'; value: number } },
  ) => { render(): { asPng(): Uint8Array } };
}

/** The SVG as PNG, or a CliError that says how to install resvg. */
export async function svgToPng(
  svg: string,
  load: () => Promise<Resvg> = () => import('@resvg/resvg-js') as Promise<Resvg>,
): Promise<Uint8Array> {
  let resvg: Resvg;
  try {
    resvg = await load();
  } catch {
    throw new CliError(
      'naur card --png needs @resvg/resvg-js, an optional package. Install it next to naur ' +
        '(npm install -g @resvg/resvg-js, or add it to your project), or use the SVG card.',
    );
  }
  return new resvg.Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
}

export function registerCardCommand(program: Command, io: CliIo): void {
  program
    .command('card')
    .description('write the shareable card (1200×630 SVG, or PNG with --png)')
    .option('--theme <theme>', 'light or dark', 'dark')
    .option('--out <file>', 'where to write it (default: .naur/cache/card.svg or .png)')
    .option('--png', 'a PNG instead of an SVG (needs @resvg/resvg-js)')
    .option('--show-hotspot', 'name the function you understand least on the card')
    .action(async (options: CardOptions, command: Command) => {
      const globals = command.optsWithGlobals<Globals>();
      const theme = options.theme ?? 'dark';
      if (theme !== 'light' && theme !== 'dark') {
        throw new CliError(`--theme ${theme} is not light or dark.`);
      }
      const ext = options.png ? 'png' : 'svg';
      // A PNG written as card.svg (or the other way round) would not open.
      const given = options.out && /\.(svg|png)$/i.exec(options.out)?.[1]?.toLowerCase();
      if (options.out && given !== ext) {
        throw new CliError(
          `--out ${options.out} should end in .${ext}${options.png ? ' with --png' : ' (add --png for a PNG)'}.`,
        );
      }
      const g = await gather(io, globals);
      const top = g.status.hotspots[0];
      const svg = renderCard({
        repo: g.repoName,
        coverage: g.status.coverage,
        weeklyChange: g.status.weeklyChange,
        streakDays: g.status.streakDays,
        agentShare: g.status.agentShare,
        theme: theme as CardTheme,
        ...(options.showHotspot && top
          ? { hotspot: { file: top.file, name: top.qualifiedName } }
          : {}),
      });
      const path = await writeNaurFile({
        root: g.context.git.root,
        cwd: io.cwd,
        out: options.out,
        fallback: `.naur/cache/card.${ext}`,
        data: options.png ? await svgToPng(svg) : svg,
      });
      if (globals.json) io.stdout(`${JSON.stringify({ path, theme, format: ext })}\n`);
      else if (!globals.quiet) io.stdout(`Wrote ${relative(io.cwd, path) || path}.\n`);
    });
}
