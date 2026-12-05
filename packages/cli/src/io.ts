import { createInterface } from 'node:readline/promises';

/** Where commands read their working folder and write output. Injected, so tests can capture it. */
export interface CliIo {
  cwd: string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Environment variables (default: process.env). */
  env?: Record<string, string | undefined>;
  /** True when a person can answer questions (stdin and stderr are terminals). Default false. */
  interactive?: boolean;
  /** Asks a question and returns the answer. Only called when `interactive` is true. */
  prompt?(question: string): Promise<string>;
  /** The terminal, for the full-screen drill UI: present when stdin and stdout are terminals. */
  terminal?: { stdin: NodeJS.ReadStream; stdout: NodeJS.WriteStream };
  /** Typed input for `naur drill --plain` (default: process.stdin). */
  input?: NodeJS.ReadableStream;
  /** Opens a local file with the system's default program (naur report --open). */
  open?(path: string): Promise<void>;
}

async function ask(question: string): Promise<string> {
  // Questions go to stderr, so stdout stays clean for --json.
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

export const processIo = (): CliIo => ({
  cwd: process.cwd(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
  interactive: Boolean(process.stdin.isTTY && process.stderr.isTTY),
  prompt: ask,
  ...(process.stdin.isTTY && process.stdout.isTTY
    ? { terminal: { stdin: process.stdin, stdout: process.stdout } }
    : {}),
  input: process.stdin,
});
