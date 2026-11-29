// Streams the records of a JSONL agent log. Logs are opened read-only and never changed
// (CLAUDE.md rule 6). A line that is not valid JSON (corrupt, binary, or the half-written last
// line of a running session) is skipped with a warning; reading never fails.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import * as zlib from 'node:zlib';
import type { LogWarning } from '@naur/core';

export interface JsonlRecord {
  /** 1-based line number in the (decompressed) log. */
  line: number;
  value: unknown;
}

/** Node's zstd decoder (Node 22.15+); undefined on older versions. */
const createZstdDecompress = (zlib as { createZstdDecompress?: () => NodeJS.ReadWriteStream })
  .createZstdDecompress;

/** Records of a log file; `.zst` files (compressed Codex rollouts) are decompressed on the fly. */
export async function* readJsonl(
  file: string,
  onWarning: (warning: LogWarning) => void = () => {},
): AsyncIterable<JsonlRecord> {
  let input: Readable;
  try {
    const raw = createReadStream(file, { flags: 'r' });
    if (file.endsWith('.zst')) {
      if (!createZstdDecompress) {
        onWarning({
          file,
          message: 'Skipped a compressed log: reading .zst files needs Node 22.15 or later.',
        });
        raw.destroy();
        return;
      }
      input = raw.pipe(createZstdDecompress()) as unknown as Readable;
      raw.on('error', (error) => input.destroy(error));
    } else {
      input = raw;
    }
  } catch (error) {
    onWarning({ file, message: `Could not open the log: ${describe(error)}` });
    return;
  }

  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  let line = 0;
  try {
    for await (const text of lines) {
      line++;
      if (text.trim() === '') continue;
      // A byte order mark before the first record is not part of the JSON.
      const json = line === 1 && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
      try {
        yield { line, value: JSON.parse(json) as unknown };
      } catch {
        onWarning({
          file,
          line,
          message: 'Skipped a line that is not valid JSON (corrupt or truncated).',
        });
      }
    }
  } catch (error) {
    onWarning({
      file,
      ...(line > 0 ? { line } : {}),
      message: `Could not read the log: ${describe(error)}`,
    });
  } finally {
    lines.close();
    input.destroy();
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
