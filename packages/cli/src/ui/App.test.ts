// Phase 9 acceptance: the UI renders correctly at 80 columns. Every screen, for every drill
// type, is rendered at 80×24 and compared with a golden file; no line may be wider than 80.
import type { SessionRecord } from '@naur/core';
import type { SessionDrill } from '@naur/drills';
import { render } from 'ink-testing-library';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { EndSummary, SessionAi } from '../drill/engine.ts';
import { App } from './App.ts';
import { width } from './format.ts';
import {
  drills,
  explainDrill,
  fakeAi,
  longSpotBug,
  START,
  testSession,
  wordyPredict,
} from './session-fixture.ts';

const COLUMNS = 80;
const ROWS = 24;

function setup(
  sessions: SessionRecord[] = [],
  options: { drills?: SessionDrill[]; columns?: number; rows?: number; ai?: SessionAi } = {},
) {
  const { session, now, advance } = testSession(sessions, options.drills, options.ai);
  const done: EndSummary[] = [];
  const app = render(
    createElement(App, {
      session,
      color: false,
      columns: options.columns ?? COLUMNS,
      rows: options.rows ?? ROWS,
      now,
      onDone: (s: EndSummary) => done.push(s),
    }),
  );
  const press = async (keys: string) => {
    app.stdin.write(keys);
    await new Promise((resolve) => setTimeout(resolve, 30));
  };
  return { app, press, done, advance };
}

const ENTER = '\r';

/** Waits until `ready` is true (the AI answers asynchronously), for up to 5 s. */
async function until(ready: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!ready() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
}
const DOWN = '\u001B[B';

/**
 * Checks the frame fits the terminal (with a row to spare, so it never fills the screen) and
 * matches its golden file.
 */
async function golden(frame: string | undefined, name: string, columns = COLUMNS, rows = ROWS) {
  const text = frame ?? '';
  // Without colour there are no escape codes at all.
  expect(text).not.toContain('\u001B');
  for (const line of text.split('\n')) {
    expect(width(line), `too wide: "${line}"`).toBeLessThanOrEqual(columns);
  }
  expect(text.split('\n').length).toBeLessThan(rows);
  await expect(`${text}\n`).toMatchFileSnapshot(`__screens__/${name}.txt`);
}

// Rendering every screen takes a few seconds under a loaded test run.
vi.setConfig({ testTimeout: 30_000 });

describe('the drill UI at 80 columns', () => {
  it('renders every screen of a session', async () => {
    const yesterday = new Date(START.getTime() - 86_400_000).toISOString();
    const { app, press, done, advance } = setup([
      { schemaVersion: 1, startedAt: yesterday, endedAt: yesterday, drills: 3, completed: true },
    ]);
    await press('');
    await golden(app.lastFrame(), 'start');

    await press(ENTER);
    await golden(app.lastFrame(), 'spot-bug');
    // Three presses in one chunk, as a held key sends them: all three count.
    await press(DOWN + DOWN + DOWN);
    await press('h');
    await golden(app.lastFrame(), 'spot-bug-cursor-hint');
    advance(18_000);
    await press(ENTER);
    await golden(app.lastFrame(), 'spot-bug-feedback');

    await press(ENTER);
    await golden(app.lastFrame(), 'predict-output');
    await press('2');
    advance(40_000);
    await press(ENTER);
    await golden(app.lastFrame(), 'predict-output-feedback');

    await press(ENTER);
    await press(DOWN);
    await press(' ');
    await press(DOWN);
    await golden(app.lastFrame(), 'call-path');
    advance(25_000);
    await press(ENTER);
    await golden(app.lastFrame(), 'call-path-feedback');

    await press(ENTER);
    await golden(app.lastFrame(), 'end');
    expect(done).toHaveLength(0);
    await press(ENTER);
    expect(done[0]).toMatchObject({ right: 1, wrong: 1, partial: 1, completed: true, streak: 2 });
  });

  it('quits with q and saves what was answered', async () => {
    const { app, press, done } = setup();
    await press(ENTER);
    await press('q');
    await golden(app.lastFrame(), 'quit');
    await press(ENTER);
    expect(done[0]).toMatchObject({ completed: false, skipped: 0, right: 0 });
  });

  it('scrolls a long function inside the screen, with markers where lines are hidden', async () => {
    const { app, press } = setup([], { drills: [longSpotBug(40, 30)] });
    await press(ENTER);
    await golden(app.lastFrame(), 'long-top');
    expect(app.lastFrame()).toContain('⋮');
    // A held key: 29 presses in one chunk move to line 30, and the code scrolls with them.
    await press(DOWN.repeat(29));
    await golden(app.lastFrame(), 'long-scrolled');
    expect(app.lastFrame()).toMatch(/ ▸ 30 {2}/);
  });

  it('fits a small terminal (60×16)', async () => {
    const { app, press } = setup([], { drills: [longSpotBug(40, 30)], columns: 60, rows: 16 });
    await press(ENTER);
    await golden(app.lastFrame(), 'small-terminal', 60, 16);
  });

  it('wraps a long call and long options instead of cutting them', async () => {
    const { app, press } = setup([], { drills: [wordyPredict()] });
    await press(ENTER);
    const frame = app.lastFrame() ?? '';
    await golden(frame, 'wordy-predict');
    const below = frame.slice(frame.lastIndexOf('────'));
    expect(below).not.toContain('…');
    // Every word of the call and of each option is on screen.
    const flat = below.replace(/\s+/g, ' ');
    expect(flat).toContain('currency: "EUR" })');
    expect(flat).toContain('total 43.5 EUR, due in 30 days"');
    // The code is taller than its room: Page Down scrolls it, the cursor stays on the options.
    expect(frame).toContain('pgup pgdn code');
    await press('\u001B[6~');
    const scrolled = app.lastFrame() ?? '';
    expect(scrolled).toMatch(/ {3}19 {2}/);
    expect(scrolled).not.toMatch(/ {3}14 {2}/);
    expect(scrolled).toContain('▸ 1. ');
    await golden(scrolled, 'wordy-predict-scrolled');
  });

  it('applies keys sent right after Enter, in the same chunk, to the new drill', async () => {
    const { app, press } = setup();
    await press(ENTER + DOWN + DOWN);
    expect(app.lastFrame()).toMatch(/ ▸ 16 {2}/);
  });

  it('asks an explain drill: typing, an AI hint, grading and the graded feedback', async () => {
    const { app, press } = setup([], { drills: [explainDrill()], ai: fakeAi({ score: 2 }).ai });
    await press(ENTER);
    // q, h and s are letters while typing, not commands.
    await press('It sums price times qty for each item, adds VAT, and quits early: skips');
    await press('	');
    // The AI hint arrives a moment later (slower when the machine is busy).
    await until(() => (app.lastFrame() ?? '').includes('Hint:'));
    await golden(app.lastFrame(), 'explain');
    expect(app.lastFrame()).toContain(
      'Hint: Think about what happens to an item with no quantity.',
    );
    await press(ENTER);
    await until(() => (app.lastFrame() ?? '').includes('of 3'));
    await golden(app.lastFrame(), 'explain-feedback');
    expect(app.lastFrame()).toContain('2 of 3');
  });

  it('keeps the explanation when grading fails, to try again', async () => {
    const { app, press } = setup([], {
      drills: [explainDrill()],
      ai: fakeAi({ score: 2, fail: 'Claude Code is not logged in' }).ai,
    });
    await press(ENTER);
    await press('It adds up the items and the VAT.');
    await press(ENTER);
    await until(() => (app.lastFrame() ?? '').includes('Not graded'));
    expect(app.lastFrame()).toContain('Not graded: Claude Code is not logged in');
    expect(app.lastFrame()).toContain('It adds up the items and the VAT.');
  });

  it('stops slow grading with Esc and keeps the explanation; a paste joins its lines', async () => {
    const { app, press } = setup([], {
      drills: [explainDrill()],
      ai: fakeAi({ score: 2, hang: true }).ai,
    });
    await press(ENTER);
    // A pasted paragraph arrives in one chunk with its line breaks.
    await press('It adds up the items\r\nand the VAT.');
    expect(app.lastFrame()).toContain('It adds up the items and the VAT.');
    await press(ENTER);
    await until(() => (app.lastFrame() ?? '').includes('Esc stops'));
    await press('\u001B');
    await until(() => (app.lastFrame() ?? '').includes('Not graded: Stopped.'));
    // Still on the drill, with the text, ready to try again.
    expect(app.lastFrame()).toContain('It adds up the items and the VAT.');
  });

  it('adds why a bug matters after a wrong answer, with the AI layer on', async () => {
    const { app, press } = setup([], { drills: [drills[0] as SessionDrill], ai: fakeAi().ai });
    await press(ENTER);
    await press(ENTER); // line 14: wrong
    await until(() => (app.lastFrame() ?? '').includes('free items'));
    await golden(app.lastFrame(), 'spot-bug-why');
    expect(app.lastFrame()).toContain('free items');
  });
});
