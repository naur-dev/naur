import {
  buildCallGraph,
  createModuleResolver,
  type GraphFile,
  parseImport,
  type RegionExtractor,
  splitCallee,
} from '@naur/core';
import { createTypeScriptExtractor, typescriptPlugin } from '@naur/lang-ts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type CallPathRegion,
  generateBranchDrill,
  generateCallersDrill,
  labels,
  maybeCallers,
  RESOLUTION_THRESHOLD,
  resolutionShare,
  scoreCallPath,
} from './call-path.ts';

const FILES: Record<string, string> = {
  'src/cart.ts': `export function checkout(cart: number[]): number {
  if (cart.length === 0) {
    audit();
    return 0;
  }
  return price(cart);
}

export function price(cart: number[]): number {
  return round(cart.length);
}

export function round(n: number): number {
  return n;
}

export function refund(n: number): number {
  return price([n]);
}

export function audit(): void {
  return;
}

export function unrelated(): number {
  return 1;
}

export function guarded(cart: number[]): number {
  if (isEmpty(cart)) {
    audit();
  }
  return round(1);
}

export function isEmpty(cart: number[]): boolean {
  return cart.length === 0;
}
`,
  // shaky calls methods on an unknown receiver; the repository has functions with those names,
  // so the calls are ambiguous (dropped), and only 1 of its 4 calls is resolved. It has a
  // caller, so only the 90% rule stops a drill about it.
  'src/shaky.ts': `import { price } from './cart';

export function shaky(x: Receiver): number {
  x.a();
  x.b();
  return price([]) + x.c();
}

export function useShaky(): number {
  return shaky(receiver);
}
`,
  'lib/abc.ts': `export function a(): void {}
export function b(): void {}
export function c(): void {}
`,
};

let extractor: RegionExtractor;
let regions: CallPathRegion[];
let graph: ReturnType<typeof buildCallGraph>;

beforeAll(async () => {
  extractor = await createTypeScriptExtractor();
  const plugin = typescriptPlugin();
  const files: GraphFile[] = Object.entries(FILES).map(([file, source]) => {
    const { regions: rs, captures } = extractor.analyseAll(
      file,
      source,
      [plugin.callQuery, plugin.importQuery, plugin.scopeQuery],
      { minRegionLoc: 1 },
    );
    return {
      file,
      lang: 'ts',
      isTest: false,
      regions: rs,
      calls: (captures[0] ?? []).flatMap((c) => {
        const s = c.name === 'callee' ? splitCallee(c.text) : undefined;
        return s ? [{ ...s, line: c.line }] : [];
      }),
      imports: (captures[1] ?? []).flatMap((c) => parseImport('ts', c.text)),
      locals: (captures[2] ?? []).map((c) => ({ name: c.text, line: c.line })),
    };
  });
  graph = buildCallGraph(files, createModuleResolver(Object.keys(FILES)));
  regions = files.flatMap((f) => f.regions.map((r) => ({ ...r, file: f.file })));
});

const byName = (name: string) => regions.find((r) => r.name === name) as CallPathRegion;
const fixed = () => 0.42;

describe('call-path drills', () => {
  it('asks for the real callers among non-callers from the same folder', () => {
    const result = generateCallersDrill({ target: byName('price'), regions, graph, random: fixed });
    if (!result) throw new Error('no drill');
    const { options } = result.drill.prompt;
    const chosen = result.answer.correct.map((i) => options[i]).sort();
    // shaky imports price: a resolved caller too.
    expect(chosen).toEqual(['checkout', 'refund', 'shaky']);
    expect(result.drill.prompt.mode).toBe('choose-all');
    expect(result.drill.prompt.question).toBe('Which of these functions can call price directly?');
    // Decoys come from the same folder and never call price.
    const decoys = options.filter((_, i) => !result.answer.correct.includes(i));
    expect(decoys.length).toBeGreaterThanOrEqual(2);
    for (const d of decoys) {
      expect(['round', 'audit', 'unrelated', 'guarded', 'isEmpty', 'useShaky']).toContain(d);
    }
  });

  it('never uses as a decoy a function whose call by that name was not resolved elsewhere', () => {
    const price = byName('price');
    const call = (
      caller: string,
      status: 'internal' | 'external' | 'ambiguous',
      callee?: string,
    ) => ({
      file: 'src/x.ts',
      line: 1,
      name: 'price',
      caller,
      status,
      ...(callee ? { callee } : {}),
    });
    const unsure = maybeCallers(
      {
        ...graph,
        calls: [
          call('ext', 'external'),
          call('amb', 'ambiguous'),
          call('other', 'internal', 'elsewhere'),
          call('real', 'internal', price.id),
        ],
      },
      price,
    );
    expect([...unsure].sort()).toEqual(['amb', 'ext', 'real']);
  });

  it('labels options apart by file, then by line', () => {
    const r = (file: string, startLine: number) =>
      ({ ...byName('price'), file, startLine }) as CallPathRegion;
    expect(labels([r('a.ts', 1), r('b.ts', 1), r('b.ts', 9)])).toEqual([
      'price (a.ts)',
      'price (b.ts:1)',
      'price (b.ts:9)',
    ]);
    expect(labels([r('a.ts', 1), byName('round')])).toEqual(['price', 'round']);
  });

  it('never offers a function called in the branch condition as a decoy', () => {
    for (let seed = 0; seed < 20; seed++) {
      const result = generateBranchDrill({
        target: byName('guarded'),
        regions,
        graph,
        extractor,
        plugin: typescriptPlugin(),
        source: FILES['src/cart.ts'] as string,
        random: () => (seed * 0.049) % 1,
      });
      if (!result) throw new Error('no drill');
      const { options } = result.drill.prompt;
      expect(options[result.answer.correct[0] as number]).toBe('audit');
      expect(options).not.toContain('isEmpty');
    }
  });

  it('asks what a function calls first when a branch is taken', () => {
    const result = generateBranchDrill({
      target: byName('checkout'),
      regions,
      graph,
      extractor,
      plugin: typescriptPlugin(),
      source: FILES['src/cart.ts'] as string,
      random: fixed,
    });
    if (!result) throw new Error('no drill');
    expect(result.drill.prompt.question).toBe(
      'What does checkout call first when cart.length === 0 is true?',
    );
    expect(result.drill.prompt.mode).toBe('choose-one');
    expect(result.answer.correct).toHaveLength(1);
    expect(result.drill.prompt.options[result.answer.correct[0] as number]).toBe('audit');
  });

  it('needs at least 90% of the function’s own calls resolved', () => {
    const shaky = byName('shaky');
    expect(resolutionShare(graph, shaky.id)).toBeLessThan(RESOLUTION_THRESHOLD);
    expect(resolutionShare(graph, byName('checkout').id)).toBeGreaterThanOrEqual(
      RESOLUTION_THRESHOLD,
    );
    // shaky has a resolved caller and enough non-callers beside it: only the rule stops a drill.
    expect([...(graph.callers.get(shaky.id) ?? [])]).toEqual([byName('useShaky').id]);
    expect(generateCallersDrill({ target: shaky, regions, graph })).toBeUndefined();
    // The same shape with its calls resolved (isEmpty, called by guarded) gets a drill.
    expect(
      generateCallersDrill({ target: byName('isEmpty'), regions, graph, random: fixed }),
    ).toBeDefined();
  });

  it('gives no drill for a function nobody calls', () => {
    expect(generateCallersDrill({ target: byName('unrelated'), regions, graph })).toBeUndefined();
  });

  it('scores the exact set as correct, a subset with no wrong option as partial', () => {
    const answer = { correct: [0, 2] };
    expect(scoreCallPath(answer, [2, 0])).toBe('correct');
    expect(scoreCallPath(answer, [0])).toBe('partial');
    // Any wrong option makes the answer wrong, even next to a right one.
    expect(scoreCallPath(answer, [0, 1])).toBe('wrong');
    expect(scoreCallPath(answer, [0, 1, 2])).toBe('wrong');
    expect(scoreCallPath(answer, [1, 3])).toBe('wrong');
    expect(scoreCallPath(answer, [])).toBe('wrong');
  });
});
