// --plain mode (spec section 15.2): a screen reader-friendly session with typed answers.
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { testSession } from '../ui/session-fixture.ts';
import { runPlain } from './plain.ts';

async function run(typed: string[], advanceBy = 20_000) {
  const { session, now, advance } = testSession();
  const input = new PassThrough();
  const output = new PassThrough();
  let text = '';
  output.on('data', (chunk) => {
    text += String(chunk);
  });
  const done = runPlain(session, input, output, now);
  for (const line of typed) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    advance(advanceBy);
    input.write(`${line}\n`);
  }
  input.end();
  const summary = await done;
  return { text, summary };
}

describe('--plain mode', () => {
  it('runs a whole session with typed answers, words instead of symbols', async () => {
    // Start; spot the bug: a non-number, a hint, line 17; next; predict: option 1; next;
    // call path: options 1 and 2; finish.
    const { text, summary } = await run(['', 'abc', 'h', '17', '', '1', '', '1 2', '']);
    expect(summary).toMatchObject({ right: 3, wrong: 0, completed: true });
    expect(text).not.toMatch(/[▸✓✗→─⋮]/);
    // No escape codes: no colour, no cursor movement.
    expect(text).not.toContain('\u001B');
    expect(text).toContain('17:     if (item.qty >= 0) {');
    expect(text).toContain('That is not one of the choices.');
    expect(text).toContain('Hint: Look closely at the comparisons.');
    expect(text).toContain('Right. The bug is on line 17.');
    await expect(text).toMatchFileSnapshot('__plain__/session.txt');
  });

  it('skips, quits, and treats the end of input as quit', async () => {
    const quit = await run(['', 's', 'q']);
    expect(quit.summary).toMatchObject({ skipped: 1, completed: false });
    expect(quit.text).toContain('Skipped.');
    expect(quit.text).toContain('Session saved.');
    const ended = await run(['']);
    expect(ended.summary.completed).toBe(false);
  });
});

describe('--plain explain drills', () => {
  it('reads the explanation as typed (q, h and s inside it are text), grades it and says so', async () => {
    const { explainDrill, fakeAi } = await import('../ui/session-fixture.ts');
    const { session, now, advance, saved } = testSession(
      [],
      [explainDrill()],
      fakeAi({ score: 3 }).ai,
    );
    const input = new PassThrough();
    const output = new PassThrough();
    let text = '';
    output.on('data', (c) => {
      text += String(c);
    });
    const done = runPlain(session, input, output, now);
    for (const line of [
      '',
      'too short',
      'h',
      'It sums qty times price, skips quantities of zero, then adds VAT.',
      '',
    ]) {
      await new Promise((r) => setTimeout(r, 5));
      advance(5_000);
      input.write(`${line}\n`);
    }
    input.end();
    const summary = await done;
    expect(text).toContain('Write a few more words first');
    expect(text).toContain('Hint: Think about what happens to an item with no quantity.');
    expect(text).toContain('Grading with Test AI');
    expect(text).toContain('Score: 3 of 3.');
    expect(saved.reviews[0]).toMatchObject({ subjective: true, gradedBy: 'ai', rating: 2 });
    expect(summary.right).toBe(1);
  });
});
