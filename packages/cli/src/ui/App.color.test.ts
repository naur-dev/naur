// The drill UI with colour on (spec section 15.2): escape codes are present, and once they are
// removed every line still fits 80 columns and reads the same as without colour. Colour must
// be forced before ink loads, so this file imports it after setting FORCE_COLOR.
import { describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 30_000 });
process.env.FORCE_COLOR = '1';

const ESC = String.fromCharCode(27);
const strip = (text: string) => text.replace(new RegExp(`${ESC}\\[[0-9;]*m`, 'g'), '');

describe('the drill UI with colour', () => {
  it('colours the screen and still fits 80 columns', async () => {
    const [{ render }, { createElement }, { App }, { width }, fixture] = await Promise.all([
      import('ink-testing-library'),
      import('react'),
      import('./App.ts'),
      import('./format.ts'),
      import('./session-fixture.ts'),
    ]);
    const { session, now } = fixture.testSession();
    const app = render(
      createElement(App, { session, color: true, columns: 80, rows: 24, now, onDone: () => {} }),
    );
    app.stdin.write('\r');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const frame = app.lastFrame() ?? '';
    expect(frame).toContain(`${ESC}[`);
    const plain = strip(frame);
    expect(plain).not.toContain(ESC);
    for (const line of plain.split('\n')) expect(width(line)).toBeLessThanOrEqual(80);
    expect(plain.split('\n').length).toBeLessThan(24);
    // The same text as the colourless golden screen (ink keeps a trailing space before a
    // colour reset that it trims without colour: invisible either way).
    const { readFileSync } = await import('node:fs');
    const golden = readFileSync(new URL('./__screens__/spot-bug.txt', import.meta.url), 'utf8');
    const trim = (text: string) =>
      text
        .split('\n')
        .map((l) => l.trimEnd())
        .join('\n')
        .trimEnd();
    expect(trim(plain)).toBe(trim(golden));
  });
});
