// Line fingerprints (spec section 6.3, steps 2 and 3).
//
// Normalise: LF line endings, surrounding whitespace removed, blank lines and lines with fewer
// than 4 non-space characters dropped (too generic to match, such as a lone "}").
// Fingerprint: sha1(previous + current + next) over the normalised lines, so a common line such
// as "return result;" only matches where its neighbours match too.
//
// naur extension (recorded in PROGRESS.md): each line also gets two pair fingerprints,
// (previous + current) and (current + next). A line matches if any of the three matches, so an
// agent line keeps its label when a person edits the line on one side of it. Leading
// indentation is removed too, so re-indenting agent code (a formatter run) keeps it matched.

import type { WriteEvent } from '@naur/core';
import { sha1 } from '@naur/core';

/** The normalised text of a line, or undefined if it is too short or blank to match. */
export function normaliseLine(text: string): string | undefined {
  const line = text.replace(/\r$/, '').trim();
  return line.replace(/\s/g, '').length < 4 ? undefined : line;
}

const START = '\u0002start';
const END = '\u0003end';

/** Fingerprints of one line, given its normalised neighbours (undefined: unknown). */
function fingerprintsOf(
  prev: string | undefined,
  line: string,
  next: string | undefined,
): string[] {
  const prints: string[] = [];
  if (prev !== undefined && next !== undefined) prints.push(sha1(`F\0${prev}\0${line}\0${next}`));
  if (prev !== undefined) prints.push(sha1(`B\0${prev}\0${line}`));
  if (next !== undefined) prints.push(sha1(`A\0${line}\0${next}`));
  return prints;
}

/**
 * Fingerprints for each line of a text (by 0-based index; undefined for lines that do not
 * normalise). `complete` says the text is a whole file, so its first and last lines have
 * start/end neighbours; for a hunk those neighbours are unknown and left out.
 */
export function lineFingerprints(
  lines: readonly string[],
  complete = true,
): (string[] | undefined)[] {
  const kept: { index: number; text: string }[] = [];
  lines.forEach((text, index) => {
    const normal = normaliseLine(text);
    if (normal !== undefined) kept.push({ index, text: normal });
  });
  const result: (string[] | undefined)[] = lines.map(() => undefined);
  kept.forEach(({ index, text }, k) => {
    const prev = k > 0 ? kept[k - 1]?.text : complete ? START : undefined;
    const next = k < kept.length - 1 ? kept[k + 1]?.text : complete ? END : undefined;
    result[index] = fingerprintsOf(prev, text, next);
  });
  return result;
}

/** All fingerprints of the lines an event added. */
export function eventFingerprints(event: WriteEvent): Set<string> {
  // Tools that record line hashes (Cursor) are matched by those, in their own namespace.
  if (event.lineHashes) {
    return new Set(event.lineHashes.hashes.map((hash) => `${event.lineHashes?.scheme}:${hash}`));
  }
  const context = event.context ?? {
    lines: event.addedLines,
    added: event.addedLines.map((_, i) => i),
    complete: false,
  };
  const prints = lineFingerprints(context.lines, context.complete);
  const result = new Set<string>();
  for (const index of context.added) {
    const own = prints[index];
    if (own === undefined) continue;
    for (const p of own) result.add(p);
    // A line with a neighbour the log does not show (at the edge of a diff hunk whose context
    // is only short lines such as "}", or a change without context) also gets a fingerprint of
    // the line alone, so it can still match. Only such lines get one: elsewhere the neighbours
    // stay required.
    if (own.length < 3) {
      result.add(singleLineFingerprint(normaliseLine(context.lines[index] ?? '') ?? ''));
    }
  }
  return result;
}

/** The fingerprint of a line on its own, used only for events that show no neighbours. */
export function singleLineFingerprint(normalised: string): string {
  return sha1(`S\0${normalised}`);
}

/**
 * Version of the event-to-fingerprint algorithm (normalisation, fingerprints, adapters' event
 * extraction). Caches of parsed logs built with another version are thrown away.
 */
export const FINGERPRINT_ALGORITHM_VERSION = 3;
