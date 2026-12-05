// Phase 11 acceptance (spec section 15.3): the HTML report makes zero network requests, checked
// in a real headless browser. The built CLI writes a report for a small repository of
// agent-written code; Chrome (or Edge) opens it from file:// while every request is recorded.
// playwright-core is a test-only dependency and downloads no browser: it drives the one
// installed on the machine (GitHub's runners have Chrome). Without one, the test is skipped
// locally and fails in CI.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Browser, chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const bin = resolve(import.meta.dirname, '../dist/bin/naur.mjs');
const work = mkdtempSync(join(tmpdir(), 'naur-report-browser-'));
const home = join(work, 'home');
const repo = join(work, 'shop');

const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  LOCALAPPDATA: home,
  APPDATA: home,
  XDG_DATA_HOME: home,
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  CODEX_HOME: join(home, '.codex'),
  COPILOT_HOME: join(home, '.copilot'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
  NAUR_NOW: '2026-12-05T12:00:00.000Z',
};

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-C', repo, '-c', 'user.email=me@example.com', '-c', 'user.name=Me', ...args],
    {
      encoding: 'utf8',
    },
  );

function write(file: string, text: string) {
  mkdirSync(join(repo, file, '..'), { recursive: true });
  writeFileSync(join(repo, file), text);
}

/** Installed Chrome first, then Edge; the channel playwright-core launches. */
async function launch(): Promise<Browser | undefined> {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // Not installed here: try the next one.
    }
  }
  return undefined;
}

let browser: Browser | undefined;

beforeAll(async () => {
  mkdirSync(home, { recursive: true });
  for (const [file, name] of [
    ['src/billing/invoice.ts', 'computeTotals'],
    ['src/billing/tax.ts', 'applyVat'],
    ['src/ui/cart.ts', 'renderCart'],
  ] as const) {
    write(
      file,
      `export function ${name}(items: number[]): number {
  let total = 0;
  for (const item of items) {
    total += item;
  }
  return total * 1.2;
}
`,
    );
  }
  git('init', '--quiet');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Add shop\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
  // Two days of history for the chart.
  for (const day of ['2026-12-03T12:00:00.000Z', '2026-12-05T12:00:00.000Z']) {
    execFileSync(process.execPath, [bin, 'status', '--quiet'], {
      cwd: repo,
      env: { ...env, NAUR_NOW: day },
    });
  }
  execFileSync(process.execPath, [bin, 'report'], { cwd: repo, env });
  browser = await launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('the HTML report in a headless browser (section 15.3)', () => {
  it('makes zero network requests, and everything works without one', async (context) => {
    if (!browser) {
      if (process.env.CI)
        throw new Error('No Chrome or Edge on this CI runner: the report test needs one.');
      context.skip();
      return;
    }
    const file = join(repo, '.naur', 'cache', 'report.html');
    expect(existsSync(file)).toBe(true);
    const url = pathToFileURL(file).href;
    const page = await browser.newPage();
    const requests: string[] = [];
    const errors: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    // Anything other than the file itself would be answered with an error, and recorded.
    await page.route('**/*', (route) =>
      route.request().url() === url ? route.continue() : route.abort(),
    );
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForTimeout(300);

    // The only request is the report itself: no fonts, scripts, images or anything else.
    expect(requests).toEqual([url]);
    expect(errors).toEqual([]);

    // The treemap, the history chart and the hotspot table are there.
    expect(await page.locator('#treemap .cell').count()).toBe(2);
    expect(await page.locator('#history polyline.coverage').count()).toBe(1);
    const rows = page.locator('#hotspots tbody tr');
    expect(await rows.count()).toBe(3);

    // The filter narrows the table, and says how many rows show.
    await page.fill('#q', 'billing');
    expect(await page.locator('#hotspots tbody tr:not([hidden])').count()).toBe(2);
    expect(await page.textContent('#shown')).toBe('2 of 3');
    await page.fill('#q', '');

    // Sorting by a column reorders the rows.
    await page.click('th[data-sort="rank"]');
    await page.click('th[data-sort="rank"]');
    expect(await rows.first().getAttribute('data-rank')).toBe('3');

    // The theme switch changes the colours.
    // The page's own styles, read in the browser (the DOM is not in naur's Node types).
    const background = () =>
      page.$eval('body', (body) => {
        const view = body.ownerDocument.defaultView as unknown as {
          getComputedStyle(e: unknown): { backgroundColor: string };
        };
        return view.getComputedStyle(body).backgroundColor;
      });
    const before = await background();
    await page.click('#theme');
    expect(await background()).not.toBe(before);
    await page.click('#theme');
    expect(await background()).toBe(before);

    // It prints: filters hidden, every row shown.
    await page.emulateMedia({ media: 'print' });
    expect(await page.locator('.filters').isVisible()).toBe(false);
    const pdfOrNone = await page.pdf().catch(() => undefined);
    if (pdfOrNone) expect(pdfOrNone.byteLength).toBeGreaterThan(1000);

    // Still nothing else was requested.
    expect(requests).toEqual([url]);
    expect(readFileSync(file, 'utf8')).toContain("default-src 'none'");
    await page.close();
  });
});
