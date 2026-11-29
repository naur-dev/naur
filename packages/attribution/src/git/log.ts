// Commit messages and authors, for trailers and bot authors (spec section 6.4).
import type { GitRunner } from './run.ts';

export interface CommitInfo {
  sha: string;
  authorName: string;
  authorEmail: string;
  /** Unix seconds. */
  committerTime: number;
  /** Full message, LF line endings. */
  message: string;
}

const FIELD = '\x1f';
const RECORD = '\x1e';
const FORMAT = ['%H', '%an', '%ae', '%ct', '%B'].join('%x1f') + '%x1e';

/** Parses `git log --format=<FORMAT>` output. */
export function parseLog(stdout: string): CommitInfo[] {
  const commits: CommitInfo[] = [];
  for (const record of stdout.split(RECORD)) {
    const fields = record.replace(/^\n/, '').split(FIELD);
    if (fields.length < 5) continue;
    const [sha, authorName, authorEmail, time, ...message] = fields as [
      string,
      string,
      string,
      string,
      ...string[],
    ];
    commits.push({
      sha,
      authorName,
      authorEmail,
      committerTime: Number(time),
      message: message.join(FIELD).replace(/\r\n/g, '\n').replace(/\n+$/, ''),
    });
  }
  return commits;
}

/** Reads the given commits in one git call (SHAs go through stdin, so there is no length limit). */
export async function readCommits(
  git: GitRunner,
  shas: readonly string[],
): Promise<Map<string, CommitInfo>> {
  if (shas.length === 0) return new Map();
  const { stdout } = await git.run(
    ['log', '--no-show-signature', '--no-walk=unsorted', '--stdin', `--format=${FORMAT}`],
    {
      input: `${shas.join('\n')}\n`,
    },
  );
  return new Map(parseLog(stdout).map((c) => [c.sha, c]));
}
