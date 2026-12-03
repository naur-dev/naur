// A small drill session for UI tests: one drill of each type over the same function, a
// fake clock and an in-memory writer. Not part of the CLI.
import type { Card, CoverageSnapshot, ReviewRecord, SessionRecord } from '@naur/core';
import type { SessionDrill } from '@naur/drills';
import { DrillSession, type PlannedDrill, type SessionAi } from '../drill/engine.ts';
import type { MeasuredRegion } from '../measure/index.ts';

export const START = new Date('2026-12-02T10:00:00.000Z');

const CODE = [
  'export function computeTotals(items: Item[]): Totals {',
  '  let net = 0;',
  '  for (const item of items) {',
  '    if (item.qty >= 0) {',
  '      net += item.price * item.qty; // a comment long enough to run past the right edge of the screen',
  '    }',
  '  }',
  '  const vat = round(net * VAT_RATE);',
  "  return { net, vat, gross: net + vat, note: 'done' };",
  '}',
];
const ORIGINAL = CODE.map((l) => l.replace('>= 0', '> 0'));

function region(id: string, name: string): MeasuredRegion {
  return {
    id,
    file: 'src/billing/invoice.ts',
    name,
    qualifiedName: name,
    state: 'agent',
    agentShare: 1,
    weight: 16.9,
    retrievability: 0,
    loc: 10,
    agentLines: 10,
    highConfidenceAgentLines: 10,
    lang: 'ts',
    kind: 'function',
    startLine: 14,
    endLine: 23,
    confidence: 'high',
    agents: ['claude-code'],
    churn90d: 0,
    callers: 1,
    testGap: 0,
    memory: 'none',
    contentHash: `h-${id}`,
  } as MeasuredRegion;
}

export const drills: SessionDrill[] = [
  {
    type: 'spot-bug',
    drill: {
      id: 'd1',
      type: 'spot-bug',
      regionId: 'a',
      verified: true,
      prompt: {
        question: 'One line in this function is wrong. Which one?',
        file: 'src/billing/invoice.ts',
        firstLine: 14,
        lines: CODE,
      },
    },
    answer: {
      operator: 'boundary',
      changed: [17, 17],
      originalLines: ['    if (item.qty > 0) {'],
      mutatedLines: ['    if (item.qty >= 0) {'],
      caughtBy: ['invoice.test.ts > computeTotals > ignores zero quantities'],
    },
  },
  {
    type: 'predict-output',
    drill: {
      id: 'd2',
      type: 'predict-output',
      regionId: 'b',
      verified: true,
      prompt: {
        question: 'What does this call return?',
        call: 'computeTotals([{ price: 2, qty: 3 }]).gross',
        file: 'src/billing/invoice.ts',
        firstLine: 14,
        lines: ORIGINAL,
        options: ['7.2', '6', '7.5', '0'],
      },
    },
    answer: { correct: 0, sources: ['expected', 'received', 'near-miss', 'near-miss'] },
  },
  {
    type: 'call-path',
    drill: {
      id: 'd3',
      type: 'call-path',
      regionId: 'c',
      verified: true,
      prompt: {
        question: 'Which of these functions can call computeTotals directly?',
        mode: 'choose-all',
        options: ['checkout', 'refund', 'formatInvoice', 'applyVat'],
      },
    },
    answer: { correct: [0, 1] },
  },
];

/** A session over the three drills, with a clock that only moves when told to. */
export function testSession(
  sessions: SessionRecord[] = [],
  use: SessionDrill[] = drills,
  ai?: SessionAi,
  /** A card for the first region (it has been drilled before). */
  card?: Card,
) {
  let t = START.getTime();
  const saved = { cards: [] as Card[], reviews: [] as ReviewRecord[] };
  const regions = use.map((_, i) => ({
    ...region(String.fromCharCode(97 + i), 'computeTotals'),
    ...(i === 0 && card ? { card } : {}),
  }));
  const plan: PlannedDrill[] = use.map((drill, i) => ({
    region: regions[i] as MeasuredRegion,
    kind: i === 0 ? 'due' : 'new',
    drill,
    lineHashes: [],
    code: { firstLine: 14, lines: ORIGINAL },
  }));
  const session = new DrillSession({
    ...(ai ? { ai } : {}),
    plan,
    regions,
    reviews: [] as ReviewRecord[],
    sessions,
    snapshots: [] as CoverageSnapshot[],
    budgetMs: 300_000,
    desiredRetention: 0.9,
    clock: () => new Date(t),
    writer: {
      card: async (c) => void saved.cards.push(c),
      review: async (r) => void saved.reviews.push(r),
      session: async () => {},
      snapshot: async () => {},
    },
  });
  return { session, saved, now: () => new Date(t), advance: (ms: number) => (t += ms) };
}

/** A spot-the-bug drill over a function of `length` lines, the bug on line `bugAt`. */
export function longSpotBug(length: number, bugAt: number): SessionDrill {
  const lines = Array.from({ length }, (_, i) =>
    i === 0
      ? 'export function long(x: number): number {'
      : i === length - 1
        ? '}'
        : i === bugAt - 1
          ? `  x = x >= ${i} ? x : x + 1;`
          : `  x = x > ${i} ? x : x + 1;`,
  );
  return {
    type: 'spot-bug',
    drill: {
      id: 'long',
      type: 'spot-bug',
      regionId: 'a',
      verified: true,
      prompt: {
        question: 'One line in this function is wrong. Which one?',
        file: 'src/long.ts',
        firstLine: 1,
        lines,
      },
    },
    answer: {
      operator: 'boundary',
      changed: [bugAt, bugAt],
      originalLines: [`  x = x > ${bugAt - 1} ? x : x + 1;`],
      mutatedLines: [lines[bugAt - 1] as string],
      caughtBy: [],
    },
  };
}

/** A predict-output drill whose call and options are far too long for one line. */
export function wordyPredict(): SessionDrill {
  const call =
    'formatInvoice({ customer: "Ada Lovelace", items: [{ sku: "A-1", price: 12.5, qty: 3 }, { sku: "B-2", price: 7, qty: 1 }], currency: "EUR" })';
  const long = (n: number) =>
    `"Invoice for Ada Lovelace: 3 x A-1 at 12.50, 1 x B-2 at 7.00, total ${n} EUR, due in 30 days"`;
  return {
    type: 'predict-output',
    drill: {
      id: 'wordy',
      type: 'predict-output',
      regionId: 'a',
      verified: true,
      prompt: {
        question: 'What does this call return?',
        call,
        file: 'src/invoice.ts',
        firstLine: 14,
        lines: ORIGINAL,
        options: [long(44.5), long(44.6), long(45.5), long(43.5)],
      },
    },
    answer: { correct: 0, sources: ['expected', 'near-miss', 'near-miss', 'near-miss'] },
  };
}

/** An explain drill over the sample function. */
export function explainDrill(): SessionDrill {
  return {
    type: 'explain',
    drill: {
      id: 'explain',
      type: 'explain',
      regionId: 'a',
      verified: false,
      prompt: {
        question:
          'In 2–5 sentences, explain what this function does and why: its inputs, what it returns, and an edge case.',
        file: 'src/billing/invoice.ts',
        firstLine: 14,
        lines: ORIGINAL,
      },
    },
    answer: null,
  };
}

/** A fake AI layer: a fixed grade, a fixed hint and note, and a count of grading calls. */
export function fakeAi(
  grade: { score: 0 | 1 | 2 | 3; fail?: string; hang?: boolean } = { score: 2 },
) {
  const calls = { grade: 0 };
  const ai: SessionAi = {
    label: 'Test AI',
    async grade(_planned, _text, signal) {
      calls.grade++;
      // hang: answers only when stopped (Esc), like an AI tool that takes too long.
      if (grade.hang) {
        await new Promise((_, fail) =>
          signal?.addEventListener('abort', () => fail(new Error('Stopped.')), { once: true }),
        );
      }
      if (grade.fail) throw new Error(grade.fail);
      return {
        score: grade.score,
        covered: ['adds up price times quantity', 'adds VAT'],
        missed: ['items with a quantity of zero are skipped'],
        feedback: 'Good: you named what it adds up and the VAT.',
      };
    },
    async hint() {
      return 'Think about what happens to an item with no quantity.';
    },
    async why() {
      return 'Items with a quantity of zero would be counted, so totals would include free items.';
    },
  };
  return { ai, calls };
}
