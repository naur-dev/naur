// Agent trailers and bot authors (spec section 6.4). The patterns live in data/agents.json so
// new tools can be added by pull request. Matching is case-insensitive; "^" matches at the
// start of any line of the commit message.
//
// Deviation from the spec's initial set (recorded in PROGRESS.md): trailer patterns look for
// the tool's name as a whole word in the name part of the trailer (before "<"), so a human
// co-author such as "Jane <jane.cursor@example.com>" is not an agent; bot e-mails are anchored,
// so "123+mycopilot@users.noreply.github.com" is not the Copilot bot.
import { type AgentId, AgentIdSchema, sha1 } from '@naur/core';
import { z } from 'zod';
import agentsJson from '../data/agents.json' with { type: 'json' };
import type { CommitInfo } from './git/log.ts';

const Regex = z.string().refine(
  (pattern) => {
    try {
      new RegExp(pattern, 'im');
      return true;
    } catch {
      return false;
    }
  },
  { message: 'not a valid regular expression' },
);

export const AgentPatternsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  trailers: z.array(z.strictObject({ agent: AgentIdSchema, pattern: Regex, source: z.string() })),
  botAuthors: z.array(z.strictObject({ agent: AgentIdSchema, email: Regex, source: z.string() })),
});

export type AgentPatternsFile = z.infer<typeof AgentPatternsSchema>;

export interface AgentPatterns {
  trailers: { agent: AgentId; regex: RegExp }[];
  botAuthors: { agent: AgentId; regex: RegExp }[];
  /** Hash of the pattern file, so caches built with other patterns are thrown away. */
  fingerprint: string;
}

/** Validates and compiles a pattern file (default: the bundled data/agents.json). */
export function loadAgentPatterns(file: unknown = agentsJson): AgentPatterns {
  const data = AgentPatternsSchema.parse(file);
  return {
    trailers: data.trailers.map((t) => ({ agent: t.agent, regex: new RegExp(t.pattern, 'im') })),
    botAuthors: data.botAuthors.map((b) => ({ agent: b.agent, regex: new RegExp(b.email, 'i') })),
    fingerprint: sha1(JSON.stringify(data)),
  };
}

export interface CommitAgent {
  agent: AgentId;
  source: 'trailer' | 'bot-author';
}

/**
 * The agent a commit is attributed to: a bot author first (the agent made the commit itself),
 * then the first matching trailer pattern. Undefined for an ordinary human commit.
 */
export function agentForCommit(
  patterns: AgentPatterns,
  commit: Pick<CommitInfo, 'authorEmail' | 'authorName' | 'message'>,
  enabled: { trailers: boolean; botAuthors: boolean } = { trailers: true, botAuthors: true },
): CommitAgent | undefined {
  if (enabled.botAuthors) {
    const email = commit.authorEmail.trim();
    const bot = patterns.botAuthors.find((b) => b.regex.test(email));
    if (bot) return { agent: bot.agent, source: 'bot-author' };
  }
  if (enabled.trailers) {
    const message = commit.message.replace(/\r\n/g, '\n');
    const trailer = patterns.trailers.find((t) => t.regex.test(message));
    if (trailer) return { agent: trailer.agent, source: 'trailer' };
  }
  return undefined;
}
