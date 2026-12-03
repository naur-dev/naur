import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AiPurpose, type AiResponse, CONSENT_FILE } from '@naur/ai';
import { DEFAULT_CONFIG, type NaurConfig } from '@naur/core';
import { describe, expect, it } from 'vitest';
import type { PlannedDrill } from '../drill/engine.ts';
import { drills, explainDrill, testSession } from '../ui/session-fixture.ts';
import { aiContext, rubricCache, sessionAi } from './context.ts';

const rubric = {
  purpose: 'Totals an invoice.',
  inputs: ['items'],
  outputs: ['net, vat, gross'],
  edgeCases: ['qty 0'],
};

function engineAnswering(answers: string[]) {
  const purposes: AiPurpose[] = [];
  const prompts: string[] = [];
  return {
    purposes,
    prompts,
    ai: {
      engine: {
        id: 'anthropic' as const,
        kind: 'api' as const,
        label: 'Test',
        model: 'm',
        complete: async () => ({ text: '', model: 'm' }),
      },
      ask: async (purpose: AiPurpose, req: { prompt: string }): Promise<AiResponse> => {
        purposes.push(purpose);
        prompts.push(req.prompt);
        return { text: answers.shift() ?? '', model: 'm' };
      },
    },
  };
}

describe('the session AI', () => {
  it('builds the rubric from the real code once per content hash, then grades', async () => {
    const root = mkdtempSync(join(tmpdir(), 'naur-ctx-'));
    const grade = '{"score": 2, "covered": ["totals"], "missed": [], "feedback": "Good."}';
    const e = engineAnswering([JSON.stringify(rubric), grade, grade]);
    const ai = sessionAi(e.ai, rubricCache(root));
    const { session } = testSession([], [explainDrill(), explainDrill()]);
    const planned = session.current() as PlannedDrill;
    expect((await ai.grade(planned, 'It totals the invoice and adds VAT.')).score).toBe(2);
    expect((await ai.grade(planned, 'It totals the invoice and adds VAT.')).score).toBe(2);
    // One rubric for the same code, read back from .naur/cache/rubrics.
    expect(e.purposes).toEqual(['explain-rubric', 'explain-grade', 'explain-grade']);
    expect(await rubricCache(root).get(planned.region.id, planned.region.contentHash)).toEqual(
      rubric,
    );
    // The rubric comes from the code as it is in the file.
    expect(e.prompts[0]).toContain('if (item.qty > 0)');
  });

  it('hints from the code shown, and explains why with the original and changed lines', async () => {
    const e = engineAnswering([
      'Consider an item whose quantity is zero.',
      'Free items would be counted.',
    ]);
    const ai = sessionAi(e.ai, rubricCache(mkdtempSync(join(tmpdir(), 'naur-ctx-'))));
    const { session } = testSession([], drills);
    const planned = session.current() as PlannedDrill;
    expect(await ai.hint(planned, 'Look closely at the comparisons.')).toBe(
      'Consider an item whose quantity is zero.',
    );
    expect(e.prompts[0]).toContain('if (item.qty >= 0)');
    expect(await ai.why(planned)).toBe('Free items would be counted.');
    expect(e.prompts[1]).toMatch(
      /was:\n {4}if \(item\.qty > 0\) \{\nIt became:\n {4}if \(item\.qty >= 0\) \{/,
    );
  });

  it('never sends a planted bug to a tool that keeps its prompts on disk', async () => {
    const e = engineAnswering(['a hint', 'why']);
    const keeper = { ...e.ai, engine: { ...e.ai.engine, keepsPrompts: true } };
    const ai = sessionAi(keeper, rubricCache(mkdtempSync(join(tmpdir(), 'naur-ctx-'))));
    const { session } = testSession([], drills);
    const planned = session.current() as PlannedDrill;
    expect(planned.drill.type).toBe('spot-bug');
    // The session falls back to the structural hint when this rejects.
    await expect(ai.hint(planned, 'Look closely at the comparisons.')).rejects.toThrow(
      /keeps prompts/,
    );
    expect(await ai.why(planned)).toBe('');
    expect(e.prompts).toEqual([]);
  });

  it('keeps rubrics in the personal data folder, never in the repository', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'naur-ctx-data-'));
    await rubricCache(dataDir).set('r1', 'h1', rubric);
    expect(existsSync(join(dataDir, 'rubrics', 'r1-h1.json'))).toBe(true);
    expect(await rubricCache(dataDir).get('r1', 'h1')).toEqual(rubric);
    // Another hash (the code changed) has no rubric yet; a broken file is ignored.
    expect(await rubricCache(dataDir).get('r1', 'h2')).toBeUndefined();
    writeFileSync(join(dataDir, 'rubrics', 'r1-h3.json'), '{"schemaVersion": 9}');
    expect(await rubricCache(dataDir).get('r1', 'h3')).toBeUndefined();
  });
});

describe('the AI context for a command', () => {
  const config = (over: Partial<NaurConfig['ai']>): NaurConfig => ({
    ...DEFAULT_CONFIG,
    ai: { ...DEFAULT_CONFIG.ai, ...over },
  });
  const fakeFetch = (() =>
    Promise.resolve(
      new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }] }), { status: 200 }),
    )) as typeof fetch;
  const io = (answer?: string) => {
    const err: string[] = [];
    return {
      err,
      io: {
        cwd: '.',
        stdout: () => {},
        stderr: (t: string) => void err.push(t),
        ...(answer !== undefined ? { interactive: true, prompt: async () => answer } : {}),
      },
    };
  };
  // An empty home: no AI CLI from this machine is found.
  const home = mkdtempSync(join(tmpdir(), 'naur-ctx-home-'));
  const bare = { PATH: '', HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home };
  const env = { ...bare, ANTHROPIC_API_KEY: 'k' };
  const now = () => new Date('2026-12-04T10:00:00.000Z');

  it('is nothing at all while AI is off: no detection, nothing started', async () => {
    let fetched = 0;
    const counting = (() => {
      fetched++;
      return Promise.reject(new Error('no'));
    }) as typeof fetch;
    const ctx = await aiContext({
      config: config({}),
      env,
      dataDir: mkdtempSync(join(tmpdir(), 'naur-ctx-')),
      io: io().io,
      now,
      fetch: counting,
    });
    expect(ctx).toBeUndefined();
    expect(fetched).toBe(0);
  });

  it('asks the one-time question in a terminal, and refuses to send without one', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'naur-ctx-'));
    const on = config({ enabled: true, send_code: true, provider: 'anthropic' });
    const yes = await aiContext({
      config: on,
      env,
      dataDir,
      io: io('y').io,
      now,
      fetch: fakeFetch,
    });
    expect(yes?.engine.id).toBe('anthropic');
    const reply = await yes?.ask('hint', { system: 's', prompt: 'p', json: false });
    expect(reply?.text).toBe('ok');
    expect(existsSync(join(dataDir, CONSENT_FILE))).toBe(true);
    // No terminal: an actionable error, nothing sent.
    const other = mkdtempSync(join(tmpdir(), 'naur-ctx-'));
    const silent = await aiContext({
      config: on,
      env,
      dataDir: other,
      io: io().io,
      now,
      fetch: fakeFetch,
    });
    await expect(silent?.ask('hint', { system: 's', prompt: 'p', json: false })).rejects.toThrow(
      /one-time confirmation/,
    );
    // No engine available: an AiError that says what to set up.
    await expect(
      aiContext({
        config: config({ enabled: true }),
        env: bare,
        dataDir,
        io: io().io,
        now,
        fetch: fakeFetch,
      }),
    ).rejects.toThrow(/No AI engine/);
  });
});
