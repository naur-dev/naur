/** Process exit codes (spec section 14). */
export const ExitCode = {
  Success: 0,
  UnexpectedError: 1,
  InvalidConfiguration: 2,
  CoverageBelowMin: 3,
  NotAGitRepository: 4,
  NothingToMeasure: 5,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];
