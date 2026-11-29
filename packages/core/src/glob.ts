// Minimal POSIX glob matching for test-file globs: `**` (any number of path segments),
// `*` (anything except "/"), `?` (one character except "/"). Paths are repo-relative.

const cache = new Map<string, RegExp>();

/** Converts a glob to an anchored regular expression. */
export function globToRegExp(glob: string): RegExp {
  const cached = cache.get(glob);
  if (cached) return cached;
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === '*' && glob[i + 1] === '*') {
      const atSegmentStart = i === 0 || glob[i - 1] === '/';
      const atSegmentEnd = i + 2 === glob.length || glob[i + 2] === '/';
      if (atSegmentStart && atSegmentEnd) {
        // "**/" matches zero or more directories; a trailing "**" matches everything below.
        re += i + 2 === glob.length ? '.*' : '(?:.*/)?';
        i += 2;
        continue;
      }
      re += '[^/]*';
      i += 1;
    } else if (c === '*') {
      re += '[^/]*';
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  const compiled = new RegExp(`^${re}$`);
  cache.set(glob, compiled);
  return compiled;
}

/** True if the repo-relative POSIX path matches any of the globs. */
export function matchesAnyGlob(path: string, globs: readonly string[]): boolean {
  return globs.some((glob) => globToRegExp(glob).test(path));
}

/** Converts a path to POSIX separators (CLAUDE.md rule 10). */
export function toPosixPath(path: string): string {
  return path.replace(/\\/g, '/');
}
