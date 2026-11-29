#!/usr/bin/env node
import { CommanderError } from 'commander';
import { ExitCode } from '../exit-codes.ts';
import { createProgram } from '../program.ts';

try {
  await createProgram().parseAsync(process.argv);
} catch (error) {
  if (error instanceof CommanderError) {
    process.exitCode = error.exitCode;
  } else {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = ExitCode.UnexpectedError;
  }
}
