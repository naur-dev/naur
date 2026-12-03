// naur as an MCP server (Phase 10): AI agents (Claude Code, Codex, Cursor, …) can use naur with
// their own model. Read-only tools report understanding coverage, hotspots and who wrote a
// function; the explain quiz lets an agent ask the user to explain a function in the chat,
// grade it with its own model, and record it as a subjective review graded by the agent.
//
// Anti-cheating (spec section 10.6): no tool ever returns a planted bug or the answer to an
// objective drill, and while a drill is open (the drill lock exists) the tools refuse to give
// details about any function. Objective drills only run in the user's own terminal.
//
// The protocol: JSON-RPC 2.0, one message per line on stdin/stdout (MCP stdio transport).
// Version 2025-11-25 and older; newer clients fall back to initialize when server/discover is
// not answered.
import { randomUUID } from 'node:crypto';
import {
  buildQueue,
  type Card,
  type ExplainScore,
  explainAllowed,
  explainRating,
  lineFingerprints,
  newCardsToday,
  type ReviewRecord,
  reviewCard,
} from '@naur/core';
import packageJson from '../../package.json' with { type: 'json' };

export const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

/** What the server needs from the repository: given by the command, faked in tests. */
export interface McpBackend {
  /** True while a drill is open (the drill lock exists): function details are refused. */
  drillOpen(): Promise<boolean>;
  status(): Promise<Record<string, unknown>>;
  /** Every measured region (outside tests), with its card when it has one. */
  regions(): Promise<McpRegion[]>;
  reviews(): Promise<ReviewRecord[]>;
  /** The region's code as it is in the file. */
  code(region: McpRegion): Promise<string[]>;
  findRegion(regions: McpRegion[], query: string): McpRegion;
  saveCard(card: Card): Promise<void>;
  saveReview(review: ReviewRecord): Promise<void>;
  now(): Date;
  desiredRetention: number;
  newPerDay: number;
}

export interface McpRegion {
  id: string;
  file: string;
  qualifiedName: string;
  lang: string;
  startLine: number;
  endLine: number;
  state: 'agent' | 'mixed' | 'human';
  agentShare: number;
  agents: string[];
  confidence: string;
  weight: number;
  retrievability: number;
  contentHash: string;
  testGap: number;
  callers: number;
  card?: Card;
}

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError: boolean };

const text = (value: unknown, isError = false): ToolResult => ({
  content: [
    { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) },
  ],
  isError,
});

const DRILL_OPEN =
  "A naur drill is open in the user's terminal. naur does not give function details while a " +
  'drill runs, and you should not help with it: the drill measures what the user understands. ' +
  'Try again after the drill.';

export const TOOLS = [
  {
    name: 'naur_status',
    title: 'Understanding coverage',
    description:
      'How much of the agent-written code in this repository the user understands (understanding coverage), the human baseline, agent share, streak, and the top hotspots (risky code the user knows least).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'naur_region',
    title: 'Who wrote a function, and how well it is understood',
    description:
      "For one function: who wrote it (agent, human or mixed, which agents, attribution confidence), its risk weight, the user's recall of it (0..1) and when it is next due for review. Refused while a drill is open.",
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'A region ID, "file:function", or a unique function name.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'naur_due',
    title: 'Drills due',
    description:
      "How many drills are due now and how many new agent-written functions are waiting. Drills run in the user's own terminal with `naur drill`, never through an agent.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'naur_explain_quiz_start',
    title: 'Start an explain quiz',
    description:
      'Picks a function for the user to explain in their own words (or the one given) and returns its code and a grading guide. Ask the user to explain it in 2–5 sentences WITHOUT showing or summarising the code for them, grade the answer 0–3 with the guide, then call naur_explain_quiz_record. Refused while a drill is open.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional: a region ID, "file:function" or a function name.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'naur_explain_quiz_record',
    title: 'Record an explain quiz',
    description:
      'Records the grade of an explain quiz started with naur_explain_quiz_start: 0 wrong or empty; 1 the purpose only; 2 purpose plus most inputs and outputs; 3 purpose, inputs, outputs and an edge case. Saved as a subjective review graded by the agent; it is never rated Easy.',
    inputSchema: {
      type: 'object',
      properties: {
        quiz_id: { type: 'string' },
        score: { type: 'integer', minimum: 0, maximum: 3 },
      },
      required: ['quiz_id', 'score'],
      additionalProperties: false,
    },
  },
] as const;

const GUIDE =
  'Score 0–3. 0: wrong or empty. 1: the purpose only, vaguely. 2: purpose plus most inputs and ' +
  'outputs. 3: purpose, inputs, outputs and at least one edge case, all correct. Judge the ' +
  "user's own words, be fair to plain wording, and do not count anything you told them.";

export class NaurMcpServer {
  readonly #b: McpBackend;
  readonly #quizzes = new Map<string, { region: McpRegion; lines: string[]; startedAt: number }>();

  constructor(backend: McpBackend) {
    this.#b = backend;
  }

  /** The reply to one message, or undefined for a notification. */
  async handle(raw: unknown): Promise<Record<string, unknown> | undefined> {
    if (!isRequest(raw)) {
      const id = isObject(raw) && validId(raw.id) ? raw.id : null;
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } };
    }
    const message = raw;
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id: message.id ?? null, result });
    const fail = (code: number, msg: string) => ({
      jsonrpc: '2.0',
      id: message.id ?? null,
      error: { code, message: msg },
    });
    if (message.id === undefined) return undefined; // notifications (initialized, cancelled)
    try {
      switch (message.method) {
        case 'initialize': {
          const asked = String(message.params?.protocolVersion ?? '');
          const version = (MCP_VERSIONS as readonly string[]).includes(asked)
            ? asked
            : MCP_VERSIONS[0];
          return reply({
            protocolVersion: version,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'naur', title: 'naur', version: packageJson.version },
            instructions:
              'naur measures how much of the agent-written code the user understands. Use its tools to ' +
              'see coverage and hotspots, and to run explain quizzes. Never help with a naur drill.',
          });
        }
        case 'ping':
          return reply({});
        case 'tools/list':
          return reply({ tools: TOOLS });
        case 'tools/call': {
          const name = String(message.params?.name ?? '');
          const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
          if (!TOOLS.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`);
          return reply(await this.#call(name, args));
        }
        default:
          return fail(-32601, `Method not found: ${message.method}`);
      }
    } catch (error) {
      return reply(text(error instanceof Error ? error.message : String(error), true));
    }
  }

  async #call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const b = this.#b;
    if (name === 'naur_status') return text(await b.status());
    if (name === 'naur_due') {
      const [regions, reviews] = await Promise.all([b.regions(), b.reviews()]);
      const cards = new Map(regions.flatMap((r) => (r.card ? [[r.id, r.card] as const] : [])));
      const now = b.now();
      const queue = buildQueue(regions, cards, {
        now,
        desiredRetention: b.desiredRetention,
        newPerDay: b.newPerDay,
        newToday: newCardsToday(reviews, now),
      });
      return text({
        due: queue.filter((q) => q.kind === 'due').length,
        new: queue.filter((q) => q.kind === 'new').length,
        howTo: 'The user runs `naur drill` in their own terminal (about 5 minutes).',
      });
    }
    // Everything below gives details of a function: never while a drill is open.
    if (await b.drillOpen()) return text(DRILL_OPEN, true);
    const regions = await b.regions();
    if (name === 'naur_region') {
      const r = b.findRegion(regions, String(args.query ?? ''));
      return text({
        id: r.id,
        file: r.file,
        function: r.qualifiedName,
        lines: [r.startLine, r.endLine],
        writtenBy: r.state,
        agentShare: round(r.agentShare),
        agents: r.agents,
        attributionConfidence: r.confidence,
        riskWeight: round(r.weight),
        recall: round(r.retrievability),
        nextDue: r.card?.due ?? null,
        callers: r.callers,
        tested: r.testGap < 1,
      });
    }
    if (name === 'naur_explain_quiz_start') {
      const reviews = await b.reviews();
      const now = b.now();
      // A recent objective drill, and not due again yet: a quiz never stands in for a due drill.
      const eligible = (r: McpRegion) =>
        explainAllowed(r.id, reviews, now) &&
        !(r.card?.due && Date.parse(r.card.due) <= now.getTime());
      let region: McpRegion;
      if (args.query) {
        region = b.findRegion(regions, String(args.query));
        if (!eligible(region)) {
          return text(
            `${region.qualifiedName} has had no objective drill in the last 7 days, and an explain quiz never replaces one. Ask the user to run naur drill --region ${region.id.slice(0, 10)} in their terminal first.`,
            true,
          );
        }
      } else {
        const pick = regions
          .filter((r) => r.state !== 'human' && eligible(r))
          .sort((a, c) => c.weight * (1 - c.retrievability) - a.weight * (1 - a.retrievability))[0];
        if (!pick) {
          return text(
            'No function is ready for an explain quiz: each needs an objective drill in the last 7 days. The user can run naur drill in their terminal.',
            true,
          );
        }
        region = pick;
      }
      const lines = await b.code(region);
      const quizId = randomUUID();
      this.#quizzes.set(quizId, { region, lines, startedAt: Date.now() });
      return text({
        quiz_id: quizId,
        file: region.file,
        function: region.qualifiedName,
        lines: [region.startLine, region.endLine],
        language: region.lang,
        code: lines.join('\n'),
        grading: GUIDE,
        next: 'Ask the user to explain this function in 2–5 sentences, grade it, then call naur_explain_quiz_record.',
      });
    }
    // naur_explain_quiz_record
    const quiz = this.#quizzes.get(String(args.quiz_id ?? ''));
    const score = Number(args.score);
    if (!quiz) return text('Unknown quiz_id: start a quiz with naur_explain_quiz_start.', true);
    if (!Number.isInteger(score) || score < 0 || score > 3)
      return text('score must be 0, 1, 2 or 3.', true);
    this.#quizzes.delete(String(args.quiz_id));
    const now = b.now();
    const rating = explainRating(score as ExplainScore, false);
    // The card as it is now: a drill may have reviewed this function since the quiz started.
    const region = (await b.regions()).find((r) => r.id === quiz.region.id);
    if (!region) return text('That function is gone from the repository: nothing recorded.', true);
    const reviewed = reviewCard(region.card, region.id, rating, now, {
      desiredRetention: b.desiredRetention,
    });
    const card: Card = {
      ...reviewed,
      // An agent's grade never moves the next objective drill (section 10.4).
      ...(region.card?.due ? { due: region.card.due } : {}),
      contentHash: quiz.region.contentHash,
      lineHashes: lineFingerprints(quiz.lines.join('\n')),
    };
    await b.saveCard(card);
    await b.saveReview({
      schemaVersion: 2,
      regionId: region.id,
      drillType: 'explain',
      correct: score >= 2,
      usedHint: false,
      ms: Math.max(0, Math.round(Date.now() - quiz.startedAt)),
      rating,
      subjective: true,
      gradedBy: 'agent',
      at: now.toISOString(),
    });
    return text({
      recorded: true,
      rating: ['Again', 'Hard', 'Good', 'Easy'][rating - 1],
      nextDue: card.due,
    });
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const validId = (v: unknown): v is string | number | null =>
  v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));

/** A JSON-RPC 2.0 request or notification; anything else gets Invalid Request. */
function isRequest(v: unknown): v is JsonRpcRequest {
  return (
    isObject(v) &&
    v.jsonrpc === '2.0' &&
    typeof v.method === 'string' &&
    (v.id === undefined || validId(v.id)) &&
    (v.params === undefined || isObject(v.params))
  );
}

/**
 * Serves MCP on a pair of streams: one JSON-RPC message per line in, one per line out.
 * Resolves when the input ends.
 */
export async function serveStdio(
  server: NaurMcpServer,
  input: NodeJS.ReadableStream,
  write: (line: string) => void,
): Promise<void> {
  const { createInterface } = await import('node:readline');
  const rl = createInterface({ input, terminal: false });
  const pending: Promise<void>[] = [];
  for await (const raw of rl) {
    const line = String(raw).trim();
    if (!line) continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        }),
      );
      continue;
    }
    pending.push(
      server.handle(message).then(
        (reply) => {
          if (reply) write(JSON.stringify(reply));
        },
        (error: unknown) => {
          const id = isObject(message) && validId(message.id) ? message.id : null;
          write(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              error: { code: -32603, message: `Internal error: ${String(error)}` },
            }),
          );
        },
      ),
    );
  }
  await Promise.all(pending);
}
