// naur mcp (Phase 10): the MCP protocol over stdio, the read-only tools, the explain quiz graded
// by the agent, and the anti-cheating rule (section 10.6): no function details while a drill
// is open.
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import type { Card, ReviewRecord } from '@naur/core';
import { describe, expect, it } from 'vitest';
import { type McpBackend, type McpRegion, NaurMcpServer, serveStdio, TOOLS } from './server.ts';

const NOW = new Date('2026-12-04T10:00:00.000Z');

const region = (id: string, extra: Partial<McpRegion> = {}): McpRegion => ({
  id,
  file: `src/${id}.ts`,
  qualifiedName: id,
  lang: 'ts',
  startLine: 1,
  endLine: 3,
  state: 'agent',
  agentShare: 1,
  agents: ['claude-code'],
  confidence: 'high',
  weight: 5,
  retrievability: 0.2,
  contentHash: `h-${id}`,
  testGap: 0,
  callers: 1,
  ...extra,
});

function backend(options: { drillOpen?: boolean; reviews?: ReviewRecord[] } = {}) {
  const saved = { cards: [] as Card[], reviews: [] as ReviewRecord[] };
  const regions = [
    region('clamp'),
    region('total', { weight: 9 }),
    region('helper', { state: 'human', agentShare: 0 }),
  ];
  const b: McpBackend = {
    drillOpen: async () => options.drillOpen ?? false,
    status: async () => ({ coverage: 0.41 }),
    regions: async () => regions,
    reviews: async () => options.reviews ?? [],
    code: async (r) => [`function ${r.qualifiedName}() {`, '  return 1;', '}'],
    findRegion: (rs, q) => {
      const r = rs.find((x) => x.id === q || x.qualifiedName === q);
      if (!r) throw new Error(`No function matches "${q}".`);
      return r;
    },
    saveCard: async (c) => void saved.cards.push(c),
    saveReview: async (r) => void saved.reviews.push(r),
    now: () => NOW,
    desiredRetention: 0.9,
    newPerDay: 5,
  };
  return { server: new NaurMcpServer(b), saved, regions };
}

const call = async (server: NaurMcpServer, name: string, args: Record<string, unknown> = {}) => {
  const reply = (await server.handle({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name, arguments: args },
  })) as {
    result: { content: { text: string }[]; isError: boolean };
  };
  const text = reply.result.content[0]?.text ?? '';
  let json: Record<string, unknown> | undefined;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = undefined;
  }
  return { isError: reply.result.isError, text, json };
};

const objective = (regionId: string, daysAgo: number): ReviewRecord => ({
  schemaVersion: 2,
  regionId,
  drillType: 'spot-bug',
  correct: true,
  usedHint: false,
  ms: 1000,
  rating: 3,
  subjective: false,
  at: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
});

describe('the MCP protocol', () => {
  it('initializes with a version both sides know, lists tools, and answers ping', async () => {
    const { server } = backend();
    const init = (await server.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 't', version: '1' },
      },
    })) as {
      result: { protocolVersion: string; serverInfo: { name: string }; capabilities: object };
    };
    expect(init.result).toMatchObject({
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'naur' },
      capabilities: { tools: {} },
    });
    const unknown = (await server.handle({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '2099-01-01' },
    })) as {
      result: { protocolVersion: string };
    };
    expect(unknown.result.protocolVersion).toBe('2025-11-25');
    expect(
      await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    ).toBeUndefined();
    const list = (await server.handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' })) as {
      result: { tools: { name: string; inputSchema: object }[] };
    };
    expect(list.result.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    expect(list.result.tools.every((t) => typeof t.inputSchema === 'object')).toBe(true);
    expect(await server.handle({ jsonrpc: '2.0', id: 4, method: 'ping' })).toEqual({
      jsonrpc: '2.0',
      id: 4,
      result: {},
    });
  });

  it('reports unknown methods and tools as JSON-RPC errors, and failures as tool errors', async () => {
    const { server } = backend();
    expect(await server.handle({ jsonrpc: '2.0', id: 5, method: 'server/discover' })).toMatchObject(
      { error: { code: -32601 } },
    );
    expect(
      await server.handle({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'nope' },
      }),
    ).toMatchObject({
      error: { code: -32602 },
    });
    const missing = await call(server, 'naur_region', { query: 'ghost' });
    expect(missing).toMatchObject({ isError: true });
    expect(missing.text).toMatch(/No function matches/);
  });

  it('frames messages one per line on stdio, answers each, and survives a bad line', async () => {
    const { server } = backend();
    const input = new PassThrough();
    const out: string[] = [];
    const done = serveStdio(server, input, (line) => out.push(line));
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.write('not json\n');
    input.write(
      '{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n',
    );
    input.end();
    await done;
    expect(out).toHaveLength(3);
    for (const line of out) {
      expect(line).not.toContain('\n');
      expect(JSON.parse(line).jsonrpc).toBe('2.0');
    }
    expect(JSON.parse(out[1] as string).error.code).toBe(-32700);
  });

  it('answers anything that is not a request with Invalid Request, never a crash', async () => {
    const { server } = backend();
    for (const bad of [
      null,
      42,
      'ping',
      [],
      [{ jsonrpc: '2.0', id: 1, method: 'ping' }],
      { id: 1, method: 'ping' },
      { jsonrpc: '2.0', id: 1 },
      { jsonrpc: '2.0', id: 1, method: 7 },
      { jsonrpc: '2.0', id: { x: 1 }, method: 'ping' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: 'naur_status' },
    ]) {
      const reply = (await server.handle(bad)) as { id: unknown; error: { code: number } };
      expect(reply.error.code).toBe(-32600);
    }
    // The id is echoed when it is a valid one.
    expect(await server.handle({ id: 5, method: 'ping' })).toMatchObject({ id: 5 });
    // Over stdio, a line that is valid JSON but not a request gets an answer too.
    const input = new PassThrough();
    const out: string[] = [];
    const done = serveStdio(server, input, (line) => out.push(line));
    input.end('[]\n"x"\n{"jsonrpc":"2.0","id":9,"method":"ping"}\n');
    await done;
    expect(out.map((l) => JSON.parse(l).error?.code ?? 'ok').sort()).toEqual([
      -32600,
      -32600,
      'ok',
    ]);
  });
});

describe('the tools', () => {
  it('report coverage, what is due, and who wrote a function', async () => {
    const { server } = backend();
    expect((await call(server, 'naur_status')).json).toEqual({ coverage: 0.41 });
    expect((await call(server, 'naur_due')).json).toMatchObject({ due: 0, new: 2 });
    const r = await call(server, 'naur_region', { query: 'clamp' });
    expect(r.json).toMatchObject({
      function: 'clamp',
      writtenBy: 'agent',
      agents: ['claude-code'],
      recall: 0.2,
      tested: true,
    });
  });

  it('refuse every function detail while a drill is open (section 10.6)', async () => {
    const { server } = backend({ drillOpen: true, reviews: [objective('clamp', 1)] });
    for (const [name, args] of [
      ['naur_region', { query: 'clamp' }],
      ['naur_explain_quiz_start', {}],
    ] as const) {
      const result = await call(server, name, args);
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/drill is open/);
      expect(result.text).not.toMatch(/function clamp/);
    }
    // Coverage numbers are not function details: still answered.
    expect((await call(server, 'naur_status')).isError).toBe(false);
  });

  it('never offers a planted bug or a drill answer', async () => {
    const text = JSON.stringify(TOOLS);
    expect(text).not.toMatch(/mutant|planted bug|answer key/i);
    // The server and its command cannot reach a planted bug at all: they never load the drill
    // engine or its mutant cache.
    for (const file of ['./server.ts', '../commands/mcp.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).not.toMatch(/@naur\/drills|readRegionMutants|mutants?\.json|cache\/mutants/);
    }
    // Every tool's answer shows only the code as it is in the file.
    const { server } = backend({ reviews: [objective('clamp', 1)] });
    for (const t of TOOLS) {
      const args =
        t.name === 'naur_region'
          ? { query: 'clamp' }
          : t.name === 'naur_explain_quiz_record'
            ? { quiz_id: 'none', score: 1 }
            : {};
      const result = await call(server, t.name, args);
      expect(result.text).not.toMatch(/return 2;|>=|mutated|originalLines/);
    }
  });
});

describe('the explain quiz, graded by the agent', () => {
  it('picks an eligible function, then records a subjective review graded by the agent, never Easy', async () => {
    const { server, saved } = backend({ reviews: [objective('clamp', 2), objective('total', 9)] });
    const start = await call(server, 'naur_explain_quiz_start');
    // total weighs more but its objective drill is older than 7 days: clamp is picked.
    expect(start.json).toMatchObject({
      function: 'clamp',
      code: 'function clamp() {\n  return 1;\n}',
    });
    expect(String(start.json?.grading)).toMatch(/Score 0–3/);
    const record = await call(server, 'naur_explain_quiz_record', {
      quiz_id: start.json?.quiz_id,
      score: 3,
    });
    expect(record.json).toMatchObject({ recorded: true, rating: 'Good' });
    expect(saved.reviews).toEqual([
      expect.objectContaining({
        regionId: 'clamp',
        drillType: 'explain',
        subjective: true,
        gradedBy: 'agent',
        rating: 3,
      }),
    ]);
    expect(saved.cards[0]?.lineHashes?.length).toBe(3);
    // A quiz is recorded once.
    expect(
      (await call(server, 'naur_explain_quiz_record', { quiz_id: start.json?.quiz_id, score: 3 }))
        .isError,
    ).toBe(true);
  });

  it('records against the card as it is now, and never moves the next objective drill', async () => {
    const { server, saved, regions } = backend({ reviews: [objective('clamp', 1)] });
    const start = await call(server, 'naur_explain_quiz_start', { query: 'clamp' });
    // While the user was explaining, a drill reviewed clamp: its card is newer now.
    const due = '2026-12-10T10:00:00.000Z';
    (regions[0] as McpRegion).card = {
      schemaVersion: 2,
      regionId: 'clamp',
      stability: 6,
      difficulty: 5,
      lastReview: '2026-12-04T09:00:00.000Z',
      reps: 3,
      lapses: 0,
      source: 'review',
      state: 'review',
      due,
    };
    await call(server, 'naur_explain_quiz_record', { quiz_id: start.json?.quiz_id, score: 3 });
    expect(saved.cards[0]).toMatchObject({ reps: 4, due });
    // A region that is due again is not offered for a quiz: it needs its objective drill.
    const dueNow = backend({ reviews: [objective('clamp', 1)] });
    (dueNow.regions[0] as McpRegion).card = {
      ...((regions[0] as McpRegion).card as Card),
      due: '2026-12-04T09:00:00.000Z',
    };
    expect((await call(dueNow.server, 'naur_explain_quiz_start')).text).toMatch(
      /No function is ready/,
    );
    // A function that is gone from the repository records nothing.
    const gone = backend({ reviews: [objective('clamp', 1)] });
    const quiz = await call(gone.server, 'naur_explain_quiz_start', { query: 'clamp' });
    gone.regions.splice(0, 1);
    const r = await call(gone.server, 'naur_explain_quiz_record', {
      quiz_id: quiz.json?.quiz_id,
      score: 2,
    });
    expect(r.text).toMatch(/gone/);
    expect(gone.saved.reviews).toEqual([]);
  });

  it('refuses a function without a recent objective drill, and bad scores', async () => {
    const { server } = backend({ reviews: [objective('clamp', 2)] });
    const notYet = await call(server, 'naur_explain_quiz_start', { query: 'total' });
    expect(notYet.isError).toBe(true);
    expect(notYet.text).toMatch(/never replaces/);
    const none = await call(backend().server, 'naur_explain_quiz_start');
    expect(none.text).toMatch(/No function is ready/);
    const start = await call(server, 'naur_explain_quiz_start', { query: 'clamp' });
    expect(
      (await call(server, 'naur_explain_quiz_record', { quiz_id: start.json?.quiz_id, score: 4 }))
        .text,
    ).toMatch(/0, 1, 2 or 3/);
  });
});
