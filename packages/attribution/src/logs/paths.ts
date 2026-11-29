// Paths found in agent logs, compared with the repository root (spec section 22, Phase 4:
// "Windows path handling"). Logs hold absolute paths in the agent's own spelling: Windows
// paths with either separator and any drive-letter case, MSYS paths such as /e/naur, or POSIX.

/**
 * One comparable spelling: "/" separators, no trailing "/", a lower-case drive letter;
 * extended paths (\\?\E:\x) become "e:/x" and network paths (\\server\share, \\?\UNC\...)
 * become "//server/share". With `windows`, MSYS paths (/e/x, from Git Bash) become "e:/x" too;
 * elsewhere "/e/x" is an ordinary POSIX path.
 * A "\" is always treated as a separator: agents do not write file names containing one.
 */
export function normaliseLogPath(path: string, windows = false): string {
  let p = path.trim().replace(/\\/g, '/');
  p = p.replace(/^\/\/[?.]\/UNC\//i, '//'); // \\?\UNC\server\share
  p = p.replace(/^\/\/[?.]\//, ''); // \\?\E:\x and \\.\E:\x
  const network = p.startsWith('//');
  if (windows) p = p.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:');
  p = p.replace(/^([a-zA-Z]):/, (_, drive: string) => `${drive.toLowerCase()}:`);
  p = (network ? '/' : '') + p.replace(/\/{2,}/g, '/');
  if (/^[a-z]:$/.test(p)) p = `${p}/`;
  if (p.length > 1 && !/^[a-z]:\/$/.test(p)) p = p.replace(/\/+$/, '');
  return p;
}

/** True for Windows drive and network paths, which compare case-insensitively. */
const isWindowsPath = (p: string) => /^[a-z]:\//.test(p) || p.startsWith('//');

/**
 * The path relative to `root` ("src/a.ts"), "" for the root itself, or undefined when the
 * path is outside it. Windows paths (and every path on Windows and macOS, whose file systems
 * ignore case by default) compare case-insensitively.
 */
export function relativeToRoot(
  path: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const windows = platform === 'win32' || isWindowsPath(normaliseLogPath(root));
  const p = normaliseLogPath(path, windows);
  const r = normaliseLogPath(root, windows);
  const ignoreCase = platform === 'darwin' || windows;
  const pc = ignoreCase ? p.toLowerCase() : p;
  const rc = ignoreCase ? r.toLowerCase() : r;
  if (pc === rc) return '';
  const prefix = rc.endsWith('/') ? rc : `${rc}/`;
  return pc.startsWith(prefix) ? p.slice(prefix.length) : undefined;
}

/** True if `a` is `b`, inside it, or one of its parent folders. */
export function isRelatedPath(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return (
    relativeToRoot(a, b, platform) !== undefined || relativeToRoot(b, a, platform) !== undefined
  );
}

/** The folder Claude Code keeps a working directory's sessions in: non-alphanumerics become "-". */
export function claudeProjectFolder(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}
