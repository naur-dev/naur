// Cursor's line hashes (~/.cursor/ai-tracking/ai-code-tracking.db, table ai_code_hashes),
// worked out on 30 November 2026 from the Cursor agent CLI 2026.11.22 and checked against a
// real capture (fixtures/logs/cursor): for each line the agent added,
//   hash = murmur3_32(`${repo-relative path}:+${normalise(line)}`, seed 0).toString(16)
// where murmur3 reads the low byte of each UTF-16 code unit (charCodeAt & 255), and normalise
// is Cursor's line normaliser below. naur computes the same hash for current lines to match.

/** MurmurHash3 (x86, 32-bit) over the low byte of each UTF-16 code unit, as Cursor computes it. */
export function cursorMurmur3(text: string, seed = 0): string {
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  const mul = (a: number, b: number) => Math.imul(a, b) >>> 0;
  const rotl = (x: number, r: number) => ((x << r) | (x >>> (32 - r))) >>> 0;
  let h = seed >>> 0;
  const tail = text.length & 3;
  const blocks = text.length - tail;
  let i = 0;
  while (i < blocks) {
    let k =
      (text.charCodeAt(i) & 255) |
      ((text.charCodeAt(i + 1) & 255) << 8) |
      ((text.charCodeAt(i + 2) & 255) << 16) |
      ((text.charCodeAt(i + 3) & 255) << 24);
    i += 4;
    k = mul(rotl(mul(k >>> 0, c1), 15), c2);
    h = (rotl((h ^ k) >>> 0, 13) * 5 + 0xe6546b64) >>> 0;
  }
  let k = 0;
  if (tail >= 3) k ^= (text.charCodeAt(i + 2) & 255) << 16;
  if (tail >= 2) k ^= (text.charCodeAt(i + 1) & 255) << 8;
  if (tail >= 1) {
    k ^= text.charCodeAt(i) & 255;
    k = mul(rotl(mul(k >>> 0, c1), 15), c2);
    h = (h ^ k) >>> 0;
  }
  h = (h ^ text.length) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = mul(h, 0x85ebca6b);
  h = (h ^ (h >>> 13)) >>> 0;
  h = mul(h, 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return h.toString(16);
}

const JS_LIKE = new Set(['.js', '.ts', '.jsx', '.tsx']);

/** Cursor's line normaliser (agent-analytics commit-scoring/line-normalizer). */
export function cursorNormaliseLine(line: string, extension: string): string {
  const ext = extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
  let n = line.trim();
  if (JS_LIKE.has(ext)) {
    n = n.replace(/\(\s*([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\)\s*=>/g, '$1=>');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: "${$1}" is the replacement text Cursor uses (a literal "${", then the first group).
    n = n.replace(/\$\{\s*([^}]+)\s*\}/g, '${$1}');
  }
  if (ext === '.py') {
    n = n.replace(/'''/g, '"').replace(/"""/g, '"').replace(/f"/g, '"').replace(/f'/g, '"');
    n = n.replace(/([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(?![=])/g, '$1=');
  }
  if (ext === '.rb') {
    n = n
      .replace(/:\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*=>/g, '$1:')
      .replace(/#\{\s*([^}]+)\s*\}/g, '#{$1}');
  }
  n = n.replace(/\s+/g, '').replace(/'/g, '"');
  if (JS_LIKE.has(ext)) n = n.replace(/`/g, '"');
  return n.replace(/;/g, '').replace(/,/g, '');
}

/** Cursor's hash of a line added to a file (repo-relative POSIX path). */
export function cursorLineHash(file: string, line: string): string {
  const dot = file.lastIndexOf('.');
  const extension = dot === -1 ? '' : file.slice(dot);
  return cursorMurmur3(`${file}:+${cursorNormaliseLine(line, extension)}`);
}
