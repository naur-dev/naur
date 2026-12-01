import { BlameIgnoreRevsError, MarksError, NotAGitRepositoryError } from '@naur/attribution';
import { ConfigError, StoreVersionError } from '@naur/core';
import { ExitCode } from './exit-codes.ts';

/** An error the CLI reports with a message and a specific exit code. */
export class CliError extends Error {
  override readonly name = 'CliError';
  readonly exitCode: ExitCode;
  constructor(message: string, exitCode: ExitCode = ExitCode.InvalidConfiguration) {
    super(message);
    this.exitCode = exitCode;
  }
}

/** The exit code for an error thrown by a command (spec section 14). */
export function exitCodeFor(error: unknown): ExitCode {
  if (error instanceof CliError) return error.exitCode;
  if (error instanceof NotAGitRepositoryError) return ExitCode.NotAGitRepository;
  if (
    error instanceof ConfigError ||
    error instanceof StoreVersionError ||
    error instanceof MarksError ||
    error instanceof BlameIgnoreRevsError
  )
    return ExitCode.InvalidConfiguration;
  return ExitCode.UnexpectedError;
}
