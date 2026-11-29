// Line diffs for write events (spec section 6.3, step 1: "For Edit events, addedLines are the
// lines in the new text that are not in the old text").

/** Lines of a text: LF or CRLF, and a final newline does not start an extra line. */
export function splitText(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** Above this many cells the LCS is skipped and every changed line counts as added. */
const MAX_LCS_CELLS = 4_000_000;

/**
 * 0-based indexes of the lines of `after` that are not in `before`: a longest-common-
 * subsequence line diff, after trimming the common prefix and suffix (edits are local, so the
 * part that needs the LCS is small).
 */
export function addedLineIndexes(before: readonly string[], after: readonly string[]): number[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  const a = before.slice(start, endBefore);
  const b = after.slice(start, endAfter);
  const range = (n: number) => Array.from({ length: n }, (_, i) => start + i);
  if (a.length === 0) return range(b.length);
  if (a.length * b.length > MAX_LCS_CELLS) return range(b.length);

  // lengths[i][j] = LCS length of a[i..] and b[j..]
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    const row = lengths[i] as Uint32Array;
    const below = lengths[i + 1] as Uint32Array;
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] =
        a[i] === b[j]
          ? (below[j + 1] as number) + 1
          : Math.max(below[j] as number, row[j + 1] as number);
    }
  }
  const added: number[] = [];
  let i = 0;
  let j = 0;
  while (j < b.length) {
    if (i < a.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (i < a.length && (lengths[i + 1]?.[j] ?? 0) >= (lengths[i]?.[j + 1] ?? 0)) {
      i++;
    } else {
      added.push(start + j);
      j++;
    }
  }
  return added;
}
