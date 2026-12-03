// Phase 9: building a session's drills for a region (spec sections 10 and 11), scoring
// answers into outcomes for the FSRS rating (section 10.5), and structural hints (15.2).
import {
  buildCallGraph,
  createModuleResolver,
  type GraphFile,
  type LiteralAssertion,
  parseImport,
  type Region,
  type RegionExtractor,
  splitCallee,
} from '@naur/core';
import { createTypeScriptExtractor, typescriptPlugin } from '@naur/lang-ts';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RegionMutants } from './cache.ts';
import { regionTextHash } from './cache.ts';
import type { CallPathRegion } from './call-path.ts';
import { findMutations } from './mutate/engine.ts';
import {
  drillsForRegion,
  hintFor,
  outcomeOf,
  type RegionDrillContext,
  type SessionDrill,
} from './session-drills.ts';

const SOURCE = `import { audit } from './audit';

export function clamp(x: number, lo: number, hi: number): number {
  if (x < lo) {
    audit();
    return lo;
  }
  if (x > hi) return hi;
  return x;
}

export function limit(x: number): number {
  return clamp(x, 0, 10);
}

export function other(): number {
  return 1;
}

export function third(): number {
  return 2;
}
`;
const AUDIT = `export function audit(): void {
  return;
}
`;

let extractor: RegionExtractor;
let context: (name: string, extra?: Partial<RegionDrillContext>) => RegionDrillContext;

beforeAll(async () => {
  extractor = await createTypeScriptExtractor();
  const plugin = typescriptPlugin();
  const files = { 'src/clamp.ts': SOURCE, 'src/audit.ts': AUDIT };
  const all: Region[] = [];
  const graphFiles: GraphFile[] = Object.entries(files).map(([file, source]) => {
    const { regions, captures } = extractor.analyseAll(
      file,
      source,
      [plugin.callQuery, plugin.importQuery, plugin.scopeQuery],
      { minRegionLoc: 1 },
    );
    all.push(...regions);
    return {
      file,
      lang: 'ts',
      isTest: false,
      regions,
      calls: (captures[0] ?? []).flatMap((c) => {
        const s = c.name === 'callee' ? splitCallee(c.text) : undefined;
        return s ? [{ ...s, line: c.line }] : [];
      }),
      imports: (captures[1] ?? []).flatMap((c) => parseImport('ts', c.text)),
      locals: (captures[2] ?? []).map((c) => ({ name: c.text, line: c.line })),
    };
  });
  const graph = buildCallGraph(graphFiles, createModuleResolver(Object.keys(files)));
  const regions: CallPathRegion[] = graphFiles.flatMap((f) =>
    f.regions.map((r) => ({ ...r, file: f.file })),
  );
  context = (name, extra = {}) => {
    const region = all.find((r) => r.name === name);
    if (!region) throw new Error(name);
    return {
      extractor,
      plugin,
      file: 'src/clamp.ts',
      source: SOURCE,
      region,
      mutants: undefined,
      untested: false,
      allowUnverified: false,
      stability: undefined,
      graph,
      regions,
      assertions: [],
      random: () => 0.3,
      ...extra,
    };
  };
});

const killedAll = (ctx: RegionDrillContext): RegionMutants => {
  const mutations = findMutations({
    extractor: ctx.extractor,
    plugin: ctx.plugin,
    file: ctx.file,
    source: ctx.source,
    region: ctx.region,
  });
  return {
    schemaVersion: 1,
    regionId: ctx.region.id,
    file: ctx.file,
    textHash: regionTextHash(ctx.source, ctx.region),
    baseline: 'passed',
    passingTests: ['clamp > a', 'clamp > b', 'clamp > c', 'clamp > d'],
    mutants: mutations.map((m) => ({
      id: m.id,
      status: 'killed' as const,
      failingTests: ['clamp > lower bound'],
      received: { 'src/clamp.test.ts:4': '0' },
    })),
    verifiedAt: '2026-12-01T00:00:00.000Z',
  };
};

const assertion: LiteralAssertion & { key: string } = {
  key: 'src/clamp.test.ts:4',
  line: 4,
  test: 'clamp > lower bound',
  call: 'clamp(-5, 1, 10)',
  callee: { name: 'clamp' },
  args: [-5, 1, 10],
  expected: 1,
  expectedText: '1',
};

describe('drills for a region', () => {
  it('builds every type the region has, with answers kept apart from prompts', () => {
    const base = context('clamp');
    const ctx = { ...base, mutants: killedAll(base), assertions: [assertion] };
    const drills = drillsForRegion(ctx);
    expect(Object.keys(drills).sort()).toEqual(['call-path', 'predict-output', 'spot-bug']);
    // Received values from killed mutants are decoys.
    const predict = drills['predict-output'];
    if (predict?.type !== 'predict-output') throw new Error('no predict-output');
    expect(predict.answer.sources).toContain('received');
    // No prompt carries its answer.
    for (const d of Object.values(drills) as SessionDrill[]) {
      expect(JSON.stringify(d.drill)).not.toContain('"correct"');
    }
  });

  it('gives no spot-the-bug drill without a verified mutant, unless unverified ones are allowed', () => {
    expect(drillsForRegion(context('clamp'))['spot-bug']).toBeUndefined();
    const untested = drillsForRegion(context('clamp', { untested: true, allowUnverified: true }));
    expect(untested['spot-bug']?.drill.verified).toBe(false);
  });

  it('asks "what does X call first" or "who calls X" only when the graph allows', () => {
    // clamp is called by limit; audit is called first in clamp's branch.
    const drills = drillsForRegion(context('clamp'));
    expect(drills['call-path']).toBeDefined();
    // other has no caller and no branch.
    expect(drillsForRegion(context('other'))['call-path']).toBeUndefined();
  });
});

describe('outcomes and hints', () => {
  it('scores each drill type', () => {
    const base = context('clamp');
    const drills = drillsForRegion({ ...base, mutants: killedAll(base), assertions: [assertion] });
    const spot = drills['spot-bug'];
    if (spot?.type !== 'spot-bug') throw new Error('no spot-bug');
    const [from] = spot.answer.changed;
    expect(outcomeOf(spot, { line: from })).toBe('correct');
    expect(outcomeOf(spot, { line: spot.drill.prompt.firstLine - 1 })).toBe('wrong');
    const predict = drills['predict-output'];
    if (predict?.type !== 'predict-output') throw new Error('no predict-output');
    expect(outcomeOf(predict, { choices: [predict.answer.correct] })).toBe('correct');
    expect(outcomeOf(predict, { choices: [(predict.answer.correct + 1) % 4] })).toBe('wrong');
    const path = drills['call-path'];
    if (path?.type !== 'call-path') throw new Error('no call-path');
    expect(outcomeOf(path, { choices: path.answer.correct })).toBe('correct');
  });

  it('gives a structural hint that never names the line or the value', () => {
    const base = context('clamp');
    const drills = drillsForRegion({ ...base, mutants: killedAll(base), assertions: [assertion] });
    for (const d of Object.values(drills) as SessionDrill[]) {
      const hint = hintFor(d);
      expect(hint.length).toBeGreaterThan(10);
      expect(hint).not.toMatch(/\d/);
    }
  });
});

describe('the explain drill (section 10.4)', () => {
  it('is built only when allowed, shows the real code, and has no answer key', () => {
    expect(drillsForRegion(context('clamp')).explain).toBeUndefined();
    const built = drillsForRegion(context('clamp', { explain: true })).explain;
    expect(built?.type).toBe('explain');
    if (built?.type !== 'explain') throw new Error('no explain drill');
    expect(built.answer).toBeNull();
    expect(built.drill.prompt.lines.join('\n')).toContain('if (x < lo)');
    expect(hintFor(built)).toMatch(/goes in, what comes out/);
  });
});
