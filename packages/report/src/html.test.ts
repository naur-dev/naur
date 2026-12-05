// Phase 11: the HTML report (section 15.3). The browser test that proves it makes no request
// is packages/cli/e2e/report-browser.test.ts; these check the document itself.
import { describe, expect, it } from 'vitest';
import { shortenStart } from './html.ts';
import { REPORT_CSP, type ReportData, renderReport } from './index.ts';

const data = (over: Partial<ReportData> = {}): ReportData => ({
  repo: 'naur-dev/shop',
  at: '2026-12-05T10:00:00.000Z',
  coverage: 0.62,
  baseline: 0.4,
  agentShare: 0.71,
  highConfidenceShare: 0.81,
  weeklyChange: 0.032,
  streakDays: 5,
  regions: { agent: 6, mixed: 2, human: 4 },
  directories: [
    { path: 'src/billing', risk: 6, coverage: 0.3, regions: 4 },
    { path: 'src/ui', risk: 3, coverage: 0.85, regions: 3 },
    { path: 'src/util', risk: 1, coverage: null, regions: 1 },
  ],
  hotspots: [
    {
      file: 'src/billing/invoice.ts',
      name: 'computeTotals',
      startLine: 6,
      state: 'agent',
      agentShare: 1,
      weight: 2.5,
      retrievability: 0.1,
      debt: 2.25,
      agents: ['claude-code'],
    },
    {
      file: 'src/ui/cart.ts',
      name: 'render',
      startLine: 3,
      state: 'mixed',
      agentShare: 0.5,
      weight: 1,
      retrievability: 0.8,
      debt: 0.1,
      agents: ['codex'],
    },
  ],
  history: [
    { at: '2026-11-28T10:00:00.000Z', coverage: 0.4, baseline: 0.5 },
    { at: '2026-12-01T10:00:00.000Z', coverage: 0.55, baseline: 0.45 },
    { at: '2026-12-05T10:00:00.000Z', coverage: 0.62, baseline: 0.4 },
  ],
  agents: [
    { agent: 'claude-code', lines: 300 },
    { agent: 'codex', lines: 100 },
  ],
  ...over,
});

describe('the HTML report (section 15.3)', () => {
  it('is one file that can load nothing: no links, sources or remote URLs, and a strict CSP', () => {
    const html = renderReport(data());
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}">`);
    expect(REPORT_CSP).toContain("default-src 'none'");
    expect(html).not.toMatch(/<link|<img|<iframe|<object|<embed|\ssrc=|@import|url\(/i);
    // The only URL is the SVG namespace inside inline SVG, if any.
    const urls = html.match(/https?:\/\/[^"'\s<)]+/g) ?? [];
    expect(urls.every((u) => u === 'http://www.w3.org/2000/svg')).toBe(true);
  });

  it('has the treemap, hotspots, history chart, agent breakdown and themes', () => {
    const html = renderReport(data());
    expect(html).toContain('<svg id="treemap"');
    // Folders coloured by coverage band; a folder with no data in grey.
    expect(html).toContain('fill="var(--red)"');
    expect(html).toContain('fill="var(--brightgreen)"');
    expect(html).toContain('fill="var(--none)"');
    expect(html).toContain('<table id="hotspots">');
    expect(html.match(/<tr data-text=/g)).toHaveLength(2);
    expect(html).toContain('<svg id="history"');
    expect(html).toContain('class="line baseline"');
    expect(html).toContain('claude-code</span>');
    expect(html).toContain('75% · 300 lines');
    expect(html).toContain('prefers-color-scheme:dark');
    expect(html).toContain('[data-theme=dark]');
    expect(html).toContain('@media print');
    expect(html).toContain('62%');
  });

  it('escapes every name, so a function called </script> cannot break out', () => {
    const evil = '</script><script>alert(1)</script>';
    const html = renderReport(
      data({
        repo: evil,
        hotspots: [
          { ...(data().hotspots[0] as ReportData['hotspots'][0]), name: evil, file: `"${evil}` },
        ],
        directories: [{ path: evil, risk: 1, coverage: 0.5, regions: 1 }],
      }),
    );
    // One script element, in any letter case: the report's own.
    expect(html.match(/<script\b/gi)).toHaveLength(1);
    expect(html).toContain('&lt;/script&gt;&lt;script&gt;alert(1)');
  });

  it('shows what is missing instead of empty charts', () => {
    const html = renderReport(
      data({ directories: [], hotspots: [], history: [], agents: [], coverage: null }),
    );
    expect(html).toContain('No agent-written code was measured.');
    expect(html).toContain('No agent-written regions.');
    expect(html).toContain('The history chart appears after a few days');
    expect(html).toContain('No team files yet');
  });

  it('shows the team total only, until 3 members have shared (section 15.6)', () => {
    const two = renderReport(
      data({
        team: {
          members: 2,
          byDirectoryShown: false,
          total: { team: 0.5, twoPerson: 0.2 },
          directories: [],
        },
      }),
    );
    expect(two).toContain('of 2 members');
    expect(two).toContain('once 3 members have shared');
    const three = renderReport(
      data({
        team: {
          members: 3,
          byDirectoryShown: true,
          total: { team: 0.5, twoPerson: 0.2 },
          directories: [{ path: 'src/billing', team: 0.75, twoPerson: 0.25 }],
        },
      }),
    );
    expect(three).toContain(
      '<code>src/billing</code></td><td class="num">75%</td><td class="num">25%</td>',
    );
  });

  it('cuts long folder names from the start, where they all look alike', () => {
    expect(shortenStart('packages/cli/src/ui', 12)).toBe('…/cli/src/ui');
    expect(shortenStart('src/ui', 12)).toBe('src/ui');
  });

  it('is the same every time (deterministic output), and matches its golden file', async () => {
    expect(renderReport(data())).toBe(renderReport(data()));
    await expect(renderReport(data())).toMatchFileSnapshot('./__snapshots__/report.html');
  });

  it('says when the hotspot table holds only the functions with the most debt', () => {
    expect(renderReport(data({ hotspotTotal: 2 }))).not.toContain('with the most debt');
    expect(renderReport(data({ hotspotTotal: 900 }))).toContain(
      'The 2 with the most debt, of 900 agent-written functions.',
    );
  });
});
