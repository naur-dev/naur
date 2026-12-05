import { Command } from 'commander';
import packageJson from '../package.json' with { type: 'json' };
import { registerBadgeCommand } from './commands/badge.ts';
import { registerCardCommand } from './commands/card.ts';
import { registerConfigCommands } from './commands/config-command.ts';
import { registerDoctorCommand } from './commands/doctor.ts';
import { registerDrillCommand } from './commands/drill.ts';
import { registerExplainCommand } from './commands/explain.ts';
import { registerInitCommand } from './commands/init.ts';
import { registerMarkCommands } from './commands/mark.ts';
import { registerMcpCommand } from './commands/mcp.ts';
import { registerPrepareCommand } from './commands/prepare.ts';
import { registerReportCommand } from './commands/report.ts';
import { registerStatusCommand } from './commands/status.ts';
import { registerTeamCommands } from './commands/team.ts';
import { ExitCode } from './exit-codes.ts';
import { type CliIo, processIo } from './io.ts';

/** The CLI version, taken from package.json at build time. */
export const version: string = packageJson.version;

/** Builds the `naur` command tree. Commands are added phase by phase (spec section 14). */
export function createProgram(io: CliIo = processIo()): Command {
  const program = new Command('naur')
    .description('Code coverage for human understanding.')
    .version(version, '-V, --version', 'print the naur version')
    .option('--repo <path>', 'repository to work on (default: current directory)')
    .option('--json', 'machine-readable output')
    .option('--no-color', 'disable colours')
    .option('--verbose', 'print more detail')
    .option('--quiet', 'print only errors')
    .showHelpAfterError()
    // With no command, show help instead of exiting silently.
    .action(() => program.help());

  // Throw instead of calling process.exit, so callers (bin, tests, VS Code) decide.
  // commander uses exit code 1 for usage errors; naur reports them as invalid configuration.
  program.exitOverride((error) => {
    const usageError = error.exitCode === 1 && error.code.startsWith('commander.');
    if (usageError) error.exitCode = ExitCode.InvalidConfiguration;
    throw error;
  });

  registerInitCommand(program, io);
  registerStatusCommand(program, io);
  registerPrepareCommand(program, io);
  registerDrillCommand(program, io);
  registerExplainCommand(program, io);
  registerMcpCommand(program, io);
  registerReportCommand(program, io);
  registerBadgeCommand(program, io);
  registerCardCommand(program, io);
  registerTeamCommands(program, io);
  registerMarkCommands(program, io);
  registerDoctorCommand(program, io);
  registerConfigCommands(program, io);

  return program;
}
