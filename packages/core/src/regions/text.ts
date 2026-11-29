// Text helpers for regions: line splitting, body normalisation and line counts.

/**
 * Splits source into lines the way tree-sitter and git count rows: only "\n" starts a new
 * line, and a "\r" before it (CRLF) is dropped. A lone "\r" is kept as part of its line, so
 * line numbers always match parse-tree rows. A leading UTF-8 byte order mark is removed.
 */
export function splitLines(source: string): string[] {
  const text = source.startsWith('﻿') ? source.slice(1) : source;
  return text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

/** Number of lines that contain something other than whitespace. */
export function countNonBlank(lines: readonly string[]): number {
  return lines.reduce((n, line) => (line.trim() === '' ? n : n + 1), 0);
}

/**
 * Normalises a region body so that formatting-only changes do not change its hash:
 * LF line endings, trailing whitespace removed, blank lines dropped, and the common
 * leading indentation removed (re-indenting or moving a function into a class is not
 * a change in what it does).
 */
export function normaliseBody(lines: readonly string[]): string {
  const kept = lines.map((line) => line.replace(/\s+$/, '')).filter((line) => line !== '');
  const indent = Math.min(...kept.map((line) => /^[ \t]*/.exec(line)?.[0].length ?? 0));
  return kept.map((line) => line.slice(Number.isFinite(indent) ? indent : 0)).join('\n');
}
