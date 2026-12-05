// Phase 11: the badge (section 15.4), the card (15.5) and the treemap layout the report uses.
// The card has golden SVGs for both themes (acceptance criterion: card snapshot tests).
import { describe, expect, it } from 'vitest';
import {
  badgeFor,
  badgeMarkdown,
  type CardInput,
  coverageColor,
  percentText,
  renderCard,
  shorten,
  squarify,
  xmlText,
} from './index.ts';

describe('the badge (section 15.4)', () => {
  it('colours coverage in four bands, matching the percentage it shows', () => {
    expect(coverageColor(0)).toBe('red');
    expect(coverageColor(0.394)).toBe('red'); // shows 39%
    expect(coverageColor(0.395)).toBe('orange'); // shows 40%
    expect(coverageColor(0.59)).toBe('orange');
    expect(coverageColor(0.6)).toBe('yellowgreen');
    expect(coverageColor(0.79)).toBe('yellowgreen');
    expect(coverageColor(0.8)).toBe('brightgreen');
    expect(coverageColor(1)).toBe('brightgreen');
  });

  it('writes shields.io endpoint JSON for each metric', () => {
    expect(badgeFor('self', 0.615)).toEqual({
      schemaVersion: 1,
      label: 'understanding',
      message: '62%',
      color: 'yellowgreen',
    });
    expect(badgeFor('team', 0.85)).toMatchObject({
      label: 'team understanding',
      color: 'brightgreen',
    });
    // Agent share is a fact, not a grade: always the same colour.
    expect(badgeFor('agent-share', 0.1)).toMatchObject({
      label: 'agent-written',
      message: '10%',
      color: 'blue',
    });
    expect(badgeFor('agent-share', 0.95).color).toBe('blue');
    expect(badgeFor('self', null)).toEqual({
      schemaVersion: 1,
      label: 'understanding',
      message: 'n/a',
      color: 'lightgrey',
    });
  });

  it('writes fractions as whole percentages', () => {
    expect(percentText(0)).toBe('0%');
    expect(percentText(0.615)).toBe('62%');
    expect(percentText(0.994)).toBe('99%');
    expect(percentText(1)).toBe('100%');
  });

  it('gives the README line for a GitHub repository', () => {
    expect(badgeMarkdown('naur-dev', 'naur', 'agent-written')).toBe(
      '![agent-written](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fnaur-dev%2Fnaur%2Fmain%2F.naur%2Fbadge.json)',
    );
  });
});

const card = (over: Partial<CardInput> = {}): CardInput => ({
  repo: 'naur-dev/shop',
  coverage: 0.62,
  weeklyChange: 0.032,
  streakDays: 5,
  agentShare: 0.71,
  theme: 'dark',
  ...over,
});

describe('the card (section 15.5)', () => {
  for (const theme of ['dark', 'light'] as const) {
    it(`matches its golden SVG in the ${theme} theme`, async () => {
      await expect(renderCard(card({ theme }))).toMatchFileSnapshot(
        `./__snapshots__/card-${theme}.svg`,
      );
    });
  }

  it('matches its golden SVG with the hotspot shown (--show-hotspot)', async () => {
    await expect(
      renderCard(card({ hotspot: { file: 'src/billing/invoice.ts', name: 'computeTotals' } })),
    ).toMatchFileSnapshot('./__snapshots__/card-hotspot.svg');
  });

  it('is 1200×630, self-contained, and names no file unless asked', () => {
    const svg = renderCard(card());
    expect(svg).toMatch(/viewBox="0 0 1200 630" width="1200" height="630"/);
    // Only the SVG namespace: no fonts, images, links or scripts to load.
    expect(svg.match(/https?:\/\/[^"]+/g)).toEqual(['http://www.w3.org/2000/svg']);
    expect(svg).not.toMatch(/<image|<script|<a |href=|@import|url\((?!#)/);
    expect(svg).not.toContain('least understood');
    for (const text of ['naur-dev/shop', '62%', '+3.2 pts', '5 days', '71%']) {
      expect(svg).toContain(text);
    }
  });

  it('shows what there is when numbers are missing, and handles odd names', () => {
    const empty = renderCard(card({ coverage: null, weeklyChange: null, streakDays: 1 }));
    expect(empty).toContain('—');
    expect(empty).toContain('no data yet');
    expect(empty).toContain('1 day<');
    expect(renderCard(card({ weeklyChange: -0.01 }))).toContain('−1.0 pts');
    expect(renderCard(card({ weeklyChange: 0.0001 }))).toContain('±0.0 pts');
    // Names are escaped and cut, so the SVG stays valid.
    const odd = renderCard(card({ repo: '<script>&"\'x' }));
    expect(odd).toContain('&lt;script&gt;&amp;&quot;&apos;x');
    expect(odd).not.toContain('<script>');
    expect(shorten('a'.repeat(50), 40)).toHaveLength(40);
    expect(xmlText('a\u0007b')).toBe('ab');
  });

  it('is the same every time (deterministic output)', () => {
    expect(renderCard(card())).toBe(renderCard(card()));
  });
});

describe('the treemap layout', () => {
  const items = [6, 6, 4, 3, 2, 2, 1].map((value, i) => ({ value, data: `d${i}` }));

  it('gives each item an area in proportion to its value, inside the box', () => {
    const rects = squarify(items, 600, 400);
    expect(rects).toHaveLength(7);
    const total = 24;
    for (const r of rects) {
      const item = items.find((i) => i.data === r.data);
      expect(r.width * r.height).toBeCloseTo(((item?.value ?? 0) / total) * 600 * 400, 6);
      expect(r.x).toBeGreaterThanOrEqual(-1e-9);
      expect(r.y).toBeGreaterThanOrEqual(-1e-9);
      expect(r.x + r.width).toBeLessThanOrEqual(600 + 1e-6);
      expect(r.y + r.height).toBeLessThanOrEqual(400 + 1e-6);
    }
    // No two rectangles overlap.
    for (const a of rects) {
      for (const b of rects) {
        if (a === b) continue;
        const overlapW = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapH = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(overlapW <= 1e-6 || overlapH <= 1e-6).toBe(true);
      }
    }
  });

  it('keeps rectangles close to squares, and is deterministic', () => {
    const rects = squarify(items, 600, 400);
    const worst = Math.max(...rects.map((r) => Math.max(r.width / r.height, r.height / r.width)));
    expect(worst).toBeLessThan(3);
    expect(squarify(items, 600, 400)).toEqual(rects);
  });

  it('leaves out empty items, and lays out nothing in an empty box', () => {
    expect(
      squarify(
        [
          { value: 0, data: 'a' },
          { value: -1, data: 'b' },
        ],
        100,
        100,
      ),
    ).toEqual([]);
    expect(squarify(items, 0, 100)).toEqual([]);
    expect(squarify([{ value: 5, data: 'only' }], 100, 50)).toEqual([
      { x: 0, y: 0, width: 100, height: 50, data: 'only' },
    ]);
  });
});
