// The shareable card (spec section 15.5): an SVG at 1200×630, the social preview size. It shows
// the repository name, understanding coverage, this week's change, the streak, the agent share
// and the naur logo. Never code, and no file or function name unless the user asks
// (--show-hotspot). Self-contained: no fonts, images or links to load. Deterministic.

export type CardTheme = 'light' | 'dark';

export interface CardInput {
  repo: string;
  /** Understanding coverage, 0..1, or null when nothing agent-written was measured. */
  coverage: number | null;
  /** Change in coverage over the last week, as a fraction (0.032 = +3.2 points), or null. */
  weeklyChange: number | null;
  streakDays: number;
  /** Share of the code an agent wrote, 0..1. */
  agentShare: number;
  theme: CardTheme;
  /** Only with --show-hotspot: the region understood least. */
  hotspot?: { file: string; name: string };
}

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

const SANS =
  "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace";

const PALETTES = {
  dark: {
    bgFrom: '#141B42',
    bgTo: '#080B1C',
    dots: '#FFFFFF',
    text: '#FFFFFF',
    muted: '#94A3C8',
    faint: '#64748B',
    panel: '#FFFFFF',
    panelOpacity: 0.06,
    track: '#FFFFFF',
    trackOpacity: 0.1,
  },
  light: {
    bgFrom: '#FFFFFF',
    bgTo: '#EEF2FF',
    dots: '#1E1B4B',
    text: '#0F172A',
    muted: '#475569',
    faint: '#94A3B8',
    panel: '#1E1B4B',
    panelOpacity: 0.05,
    track: '#1E1B4B',
    trackOpacity: 0.1,
  },
} as const;

/** Text for SVG: the five XML special characters escaped, control characters removed. */
export function xmlText(text: string): string {
  return [...text]
    .filter((ch) => ch >= ' ' || ch === '\t')
    .join('')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** At most `max` characters, with "…" when cut. */
export function shorten(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

const round1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

function changeText(change: number | null): string {
  if (change === null) return 'no data yet';
  const points = change * 100;
  if (Math.abs(points) < 0.05) return '±0.0 pts';
  return `${points > 0 ? '+' : '−'}${round1(Math.abs(points))} pts`;
}

const dayText = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** The card as an SVG document. */
export function renderCard(input: CardInput): string {
  const p = PALETTES[input.theme];
  const pct = input.coverage === null ? null : Math.round(input.coverage * 100);
  const bar = 520;
  const filled = pct === null ? 0 : Math.round((bar * pct) / 100);
  const stat = (x: number, label: string, value: string) =>
    [
      `<rect x="${x}" y="430" width="300" height="112" rx="18" fill="${p.panel}" fill-opacity="${p.panelOpacity}"/>`,
      `<text x="${x + 24}" y="472" font-family="${MONO}" font-size="20" fill="${p.muted}">${xmlText(label)}</text>`,
      `<text x="${x + 24}" y="518" font-family="${SANS}" font-size="36" font-weight="700" fill="${p.text}">${xmlText(value)}</text>`,
    ].join('\n  ');
  const hotspot = input.hotspot
    ? `<text x="72" y="590" font-family="${MONO}" font-size="20" fill="${p.muted}">least understood: ${xmlText(
        shorten(`${input.hotspot.file} › ${input.hotspot.name}`, 70),
      )}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" role="img" aria-labelledby="naur-card-title">
  <title id="naur-card-title">${xmlText(
    `${input.repo}: ${pct === null ? 'no' : `${pct}%`} understanding coverage, measured by naur`,
  )}</title>
  <defs>
    <linearGradient id="naur-card-bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${p.bgFrom}"/>
      <stop offset="1" stop-color="${p.bgTo}"/>
    </linearGradient>
    <linearGradient id="naur-card-ink" x1="38" y1="96" x2="90" y2="40" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#22D3EE"/>
      <stop offset="0.55" stop-color="#818CF8"/>
      <stop offset="1" stop-color="#C084FC"/>
    </linearGradient>
    <linearGradient id="naur-card-bar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#22D3EE"/>
      <stop offset="1" stop-color="#C084FC"/>
    </linearGradient>
    <pattern id="naur-card-dots" width="28" height="28" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1.3" fill="${p.dots}" fill-opacity="0.06"/>
    </pattern>
  </defs>
  <rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#naur-card-bg)"/>
  <rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#naur-card-dots)"/>
  <g transform="translate(72 64) scale(0.625)">
    <rect width="128" height="128" rx="30" fill="#0E1433"/>
    <path d="M38 96 V60 A26 26 0 0 1 90 60" fill="none" stroke="url(#naur-card-ink)" stroke-width="15" stroke-linecap="round"/>
    <circle cx="90" cy="80" r="6.5" fill="#C084FC" fill-opacity="0.55"/>
    <circle cx="90" cy="96" r="5" fill="#C084FC" fill-opacity="0.25"/>
  </g>
  <text x="168" y="120" font-family="${SANS}" font-size="44" font-weight="800" letter-spacing="-1" fill="${p.text}">naur</text>
  <text x="${CARD_WIDTH - 72}" y="120" text-anchor="end" font-family="${MONO}" font-size="26" fill="${p.muted}">${xmlText(
    shorten(input.repo, 40),
  )}</text>
  <text x="72" y="214" font-family="${MONO}" font-size="24" fill="${p.muted}">understanding coverage</text>
  <text x="66" y="366" font-family="${SANS}" font-size="168" font-weight="800" letter-spacing="-6" fill="${p.text}">${
    pct === null ? '—' : `${pct}%`
  }</text>
  <rect x="${CARD_WIDTH - 72 - bar}" y="300" width="${bar}" height="20" rx="10" fill="${p.track}" fill-opacity="${p.trackOpacity}"/>
  ${
    filled > 0
      ? `<rect x="${CARD_WIDTH - 72 - bar}" y="300" width="${Math.max(filled, 20)}" height="20" rx="10" fill="url(#naur-card-bar)"/>`
      : ''
  }
  ${
    pct !== null && pct < 100
      ? `<circle cx="${CARD_WIDTH - 72 - bar + Math.max(filled, 20) + 22}" cy="310" r="6" fill="#C084FC" fill-opacity="0.5"/>
  <circle cx="${CARD_WIDTH - 72 - bar + Math.max(filled, 20) + 42}" cy="310" r="4.5" fill="#C084FC" fill-opacity="0.25"/>`
      : ''
  }
  <text x="${CARD_WIDTH - 72 - bar}" y="270" font-family="${SANS}" font-size="22" fill="${p.muted}">of the agent-written code, still understood</text>
  ${stat(72, 'this week', changeText(input.weeklyChange))}
  ${stat(450, 'streak', dayText(input.streakDays))}
  ${stat(828, 'agent-written', `${Math.round(input.agentShare * 100)}%`)}
  ${hotspot}
  <text x="${CARD_WIDTH - 72}" y="590" text-anchor="end" font-family="${MONO}" font-size="20" fill="${p.faint}">npx naur-cli</text>
</svg>
`;
}
