// `git blame --line-porcelain`: who last changed each current line (spec section 6.3, step 4).
import type { GitRunner } from './run.ts';

/** The commit SHA git blame reports for lines that are not committed yet (SHA-1 repositories). */
export const UNCOMMITTED = '0000000000000000000000000000000000000000';

/** True for the all-zero SHA blame uses for uncommitted lines (SHA-1 or SHA-256). */
export function isUncommitted(sha: string): boolean {
  return /^0+$/.test(sha);
}

export interface BlameLine {
  /** 1-based line in the working-tree file. */
  line: number;
  commit: string;
  authorName: string;
  authorEmail: string;
  /** Unix seconds. */
  authorTime: number;
  /** Unix seconds. */
  committerTime: number;
}

/** Parses `--line-porcelain` output: one header block and one tab-prefixed text line per line. */
export function parseBlamePorcelain(stdout: string): BlameLine[] {
  const lines: BlameLine[] = [];
  let current: BlameLine | undefined;
  for (const raw of stdout.split('\n')) {
    if (current === undefined) {
      const header = /^([0-9a-f]{40}(?:[0-9a-f]{24})?) \d+ (\d+)(?: \d+)?$/.exec(raw);
      if (!header) continue;
      current = {
        line: Number(header[2]),
        commit: header[1] as string,
        authorName: '',
        authorEmail: '',
        authorTime: 0,
        committerTime: 0,
      };
      continue;
    }
    if (raw.startsWith('\t')) {
      lines.push(current);
      current = undefined;
      continue;
    }
    const space = raw.indexOf(' ');
    const key = space === -1 ? raw : raw.slice(0, space);
    const value = space === -1 ? '' : raw.slice(space + 1);
    if (key === 'author') current.authorName = value;
    else if (key === 'author-mail') current.authorEmail = value.replace(/^<|>$/g, '');
    else if (key === 'author-time') current.authorTime = Number(value);
    else if (key === 'committer-time') current.committerTime = Number(value);
  }
  return lines.sort((a, b) => a.line - b.line);
}

/**
 * Blames the working-tree version of a tracked file. Uncommitted lines get the all-zero SHA.
 * `-M` keeps the original author of lines moved within the file. For a staged rename, pass
 * the old path as `historyPath`: the new file's content is blamed against the old path's
 * history, so a rename keeps its attribution before it is committed.
 */
export async function blameFile(
  git: GitRunner,
  file: string,
  historyPath: string = file,
): Promise<BlameLine[]> {
  const args = ['blame', '--line-porcelain', '-M'];
  if (historyPath !== file) args.push('--contents', file, 'HEAD');
  const { stdout } = await git.run([...args, '--', historyPath]);
  return parseBlamePorcelain(stdout);
}
