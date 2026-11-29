export {
  canonicalPath,
  parseTargetArgument,
  registerMarkCommands,
  type Target,
} from './commands/mark.ts';
export { currentPlatform, loadConfig } from './config.ts';
export { CliError, exitCodeFor } from './errors.ts';
export { ExitCode } from './exit-codes.ts';
export { type CliIo, processIo } from './io.ts';
export { createProgram, version } from './program.ts';
