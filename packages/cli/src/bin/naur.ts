#!/usr/bin/env node
import { CommanderError } from 'commander';
import { exitCodeFor } from '../errors.ts';
import { createProgram } from '../program.ts';

try {
  await createProgram().parseAsync(process.argv);
} catch (error) {
  if (error instanceof CommanderError) {
    process.exitCode = error.exitCode;
  } else {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = exitCodeFor(error);
  }
}
