// Line labels from git evidence and manual marks (spec sections 6.1 and 6.3).
// Priority: manual mark (high) > session log (Phase 4) > trailer or bot author (medium) >
// default human (low). A line a human changed after an agent commit blames to the human's
// commit, so it is labelled human (step 7) and its region becomes mixed.
import type { LineLabel } from '@naur/core';
import { type BlameLine, isUncommitted } from './git/blame.ts';
import { labelFromMark, type Mark, markLookup } from './marks.ts';
import type { CommitAgent } from './trailers.ts';

/** The label for a line with no evidence: human, low confidence. */
export const defaultLabel = (line: number): LineLabel => ({
  line,
  author: 'human',
  confidence: 'low',
  source: 'default',
});

/**
 * Labels every line of a file from blame and the agent of each commit. Uncommitted lines and
 * lines from commits without agent evidence get the default label.
 */
export function labelFromBlame(
  blame: readonly BlameLine[],
  agentOf: (commit: string) => CommitAgent | undefined,
): LineLabel[] {
  return blame.map((b) => {
    const agent = isUncommitted(b.commit) ? undefined : agentOf(b.commit);
    return agent
      ? {
          line: b.line,
          author: 'agent',
          agent: agent.agent,
          confidence: 'medium',
          source: agent.source,
        }
      : defaultLabel(b.line);
  });
}

/** Default labels for a file git does not know yet (untracked): every line is uncommitted. */
export function labelUncommitted(lineCount: number): LineLabel[] {
  return Array.from({ length: lineCount }, (_, i) => defaultLabel(i + 1));
}

/** Applies manual marks on top of other labels. Marks always win. */
export function applyMarks(
  file: string,
  labels: readonly LineLabel[],
  marks: readonly Mark[],
): LineLabel[] {
  const lookup = markLookup(marks, file);
  return labels.map((label) => {
    const mark = lookup(label.line);
    return mark ? labelFromMark(mark, label.line) : label;
  });
}
