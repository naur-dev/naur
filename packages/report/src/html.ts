// The HTML report (spec section 15.3): one self-contained file. Inline CSS and script, system
// fonts, no request of any kind: a Content-Security-Policy forbids every fetch, so even a bug
// could not make one. The treemap and the history chart are drawn as SVG here, so they show
// without the script; the script only adds the hotspot filters, sorting and the theme switch.
// Deterministic: the same data gives the same bytes.
import { coverageColor, percentText } from './badge.ts';
import { xmlText } from './card.ts';
import { squarify } from './treemap.ts';

export interface ReportHotspot {
  file: string;
  name: string;
  startLine: number;
  state: 'agent' | 'mixed';
  agentShare: number;
  weight: number;
  retrievability: number;
  debt: number;
  agents: string[];
}

export interface ReportDirectory {
  path: string;
  /** Total risk: Σ weight × agent share over its agent-written regions. */
  risk: number;
  coverage: number | null;
  regions: number;
}

export interface ReportTeam {
  members: number;
  byDirectoryShown: boolean;
  total: { team: number | null; twoPerson: number | null };
  directories: { path: string; team: number | null; twoPerson: number | null }[];
}

export interface ReportData {
  repo: string;
  /** ISO time the report describes. */
  at: string;
  coverage: number | null;
  baseline: number | null;
  agentShare: number;
  highConfidenceShare: number;
  weeklyChange: number | null;
  streakDays: number;
  regions: { agent: number; mixed: number; human: number };
  directories: ReportDirectory[];
  /** Agent-written regions, highest debt first. */
  hotspots: ReportHotspot[];
  /** Agent-written regions in all, when `hotspots` holds only the first of them. */
  hotspotTotal?: number;
  /** Coverage snapshots over time (one forgetting curve), oldest first. */
  history: { at: string; coverage: number | null; baseline: number | null }[];
  /** Agent-written lines by agent tool. */
  agents: { agent: string; lines: number }[];
  team?: ReportTeam;
}

/** The policy: nothing may be loaded, only inline style and script run. */
export const REPORT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

const esc = xmlText;
const pct = (v: number | null) => (v === null ? '—' : percentText(v));

/** At most `max` characters, keeping the end ("…/cli/src/ui"): the end tells folders apart. */
export function shortenStart(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `…${chars.slice(chars.length - max + 1).join('')}`;
}

/** A colour for a coverage value, the same bands as the badge. */
function fill(coverage: number | null): string {
  if (coverage === null) return 'var(--none)';
  return `var(--${coverageColor(coverage)})`;
}

function treemap(dirs: readonly ReportDirectory[]): string {
  const w = 960;
  const h = 420;
  const rects = squarify(
    dirs.map((d) => ({ value: d.risk, data: d })),
    w,
    h,
  );
  if (rects.length === 0) return '<p class="empty">No agent-written code was measured.</p>';
  const cells = rects.map((r) => {
    const d = r.data;
    const label = r.width > 70 && r.height > 34;
    const chars = Math.max(4, Math.floor(r.width / 8));
    return `<g><title>${esc(`${d.path}: ${pct(d.coverage)} understood, ${d.regions} regions`)}</title><rect x="${r.x.toFixed(2)}" y="${r.y.toFixed(2)}" width="${r.width.toFixed(2)}" height="${r.height.toFixed(2)}" fill="${fill(d.coverage)}" class="cell"/>${
      label
        ? `<text x="${(r.x + 8).toFixed(2)}" y="${(r.y + 20).toFixed(2)}" class="cell-label">${esc(shortenStart(d.path, chars))}</text><text x="${(r.x + 8).toFixed(2)}" y="${(r.y + 38).toFixed(2)}" class="cell-value">${pct(d.coverage)}</text>`
        : ''
    }</g>`;
  });
  return `<svg id="treemap" viewBox="0 0 ${w} ${h}" role="img" aria-label="Folders sized by risk, coloured by understanding">${cells.join('')}</svg>`;
}

function historyChart(history: ReportData['history']): string {
  const points = history.filter((s) => s.coverage !== null);
  if (points.length < 2) {
    return '<p class="empty">The history chart appears after a few days of naur status or naur drill.</p>';
  }
  const w = 960;
  const h = 260;
  const pad = { l: 44, r: 16, t: 16, b: 28 };
  const times = history.map((s) => Date.parse(s.at));
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v) * (h - pad.t - pad.b);
  const line = (key: 'coverage' | 'baseline') =>
    history
      .filter((s) => s[key] !== null)
      .map((s) => `${x(Date.parse(s.at)).toFixed(1)},${y(s[key] as number).toFixed(1)}`)
      .join(' ');
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map(
      (v) =>
        `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid"/><text x="${pad.l - 8}" y="${(y(v) + 4).toFixed(1)}" class="axis" text-anchor="end">${v * 100}%</text>`,
    )
    .join('');
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const baseline = line('baseline');
  return `<svg id="history" viewBox="0 0 ${w} ${h}" role="img" aria-label="Understanding coverage over time">${grid}<text x="${pad.l}" y="${h - 6}" class="axis">${day(t0)}</text><text x="${w - pad.r}" y="${h - 6}" class="axis" text-anchor="end">${day(t1)}</text>${
    baseline ? `<polyline points="${baseline}" class="line baseline"/>` : ''
  }<polyline points="${line('coverage')}" class="line coverage"/></svg>
<p class="legend"><span class="key coverage"></span>understanding coverage${baseline ? ' <span class="key baseline"></span>human baseline' : ''}</p>`;
}

function agentBars(agents: ReportData['agents']): string {
  const total = agents.reduce((s, a) => s + a.lines, 0);
  if (total === 0) return '<p class="empty">No agent-written lines.</p>';
  return `<ul class="bars">${agents
    .map(
      (a) =>
        `<li><span class="bar-label">${esc(a.agent)}</span><span class="bar"><span style="width:${((a.lines / total) * 100).toFixed(1)}%"></span></span><span class="bar-value">${percentText(a.lines / total)} · ${a.lines} lines</span></li>`,
    )
    .join('')}</ul>`;
}

function hotspotTable(hotspots: readonly ReportHotspot[], total = hotspots.length): string {
  if (hotspots.length === 0) return '<p class="empty">No agent-written regions.</p>';
  const rows = hotspots.map(
    (h, i) =>
      `<tr data-text="${esc(`${h.file} ${h.name} ${h.agents.join(' ')}`.toLowerCase())}" data-state="${h.state}" data-debt="${h.debt}" data-rank="${i + 1}" data-r="${h.retrievability}" data-w="${h.weight}"><td class="num">${i + 1}</td><td><code>${esc(h.file)}:${h.startLine}</code><br>${esc(h.name)}</td><td>${h.state === 'agent' ? 'agent' : `mixed (${percentText(h.agentShare)})`}</td><td>${esc(h.agents.join(', ') || '—')}</td><td class="num">${h.weight.toFixed(2)}</td><td class="num">${percentText(h.retrievability)}</td><td class="num">${h.debt.toFixed(2)}</td></tr>`,
  );
  return `<div class="filters" role="group" aria-label="Filter hotspots">
<label>Search <input id="q" type="search" placeholder="file, function or agent"></label>
<label>Written by <select id="state"><option value="">anyone</option><option value="agent">agent</option><option value="mixed">mixed</option></select></label>
<label>Debt at least <input id="min" type="number" min="0" step="0.1" value="0"></label>
<span id="shown" aria-live="polite">${hotspots.length} of ${hotspots.length}</span>${
    total > hotspots.length
      ? `<span class="sub">The ${hotspots.length} with the most debt, of ${total} agent-written functions.</span>`
      : ''
  }
</div>
<table id="hotspots"><thead><tr><th data-sort="rank" class="num">#</th><th>Function</th><th>Written by</th><th>Agents</th><th data-sort="w" class="num">Risk</th><th data-sort="r" class="num">Recall</th><th data-sort="debt" class="num">Debt</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function teamSection(team: ReportTeam | undefined): string {
  if (!team) {
    return '<p class="empty">No team files yet. Each member can opt in with <code>naur team share</code>.</p>';
  }
  const total = `<p class="team-total"><strong>${pct(team.total.team)}</strong> understood by at least one of ${team.members} members · <strong>${pct(team.total.twoPerson)}</strong> by at least two</p>`;
  if (!team.byDirectoryShown) {
    return `${total}<p class="empty">Folders are shown once 3 members have shared, so no one can be singled out.</p>`;
  }
  return `${total}<table><thead><tr><th>Folder</th><th class="num">Team</th><th class="num">Two-person</th></tr></thead><tbody>${team.directories
    .map(
      (d) =>
        `<tr><td><code>${esc(d.path)}</code></td><td class="num">${pct(d.team)}</td><td class="num">${pct(d.twoPerson)}</td></tr>`,
    )
    .join('')}</tbody></table>`;
}

const STYLE = `
:root{color-scheme:light dark;--bg:#ffffff;--panel:#f5f6fb;--text:#0f172a;--muted:#475569;--line:#e2e8f0;--accent:#6366f1;--red:#ef4444;--orange:#f59e0b;--yellowgreen:#84cc16;--brightgreen:#22c55e;--none:#cbd5e1}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0b0f24;--panel:#141a3d;--text:#f1f5f9;--muted:#94a3c8;--line:#273058;--accent:#a5b4fc;--none:#334155}}
:root[data-theme=dark]{--bg:#0b0f24;--panel:#141a3d;--text:#f1f5f9;--muted:#94a3c8;--line:#273058;--accent:#a5b4fc;--none:#334155}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif}
main{max-width:1040px;margin:0 auto;padding:32px 24px 64px}header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
h1{font-size:28px;margin:0}h2{font-size:19px;margin:40px 0 12px}.sub{color:var(--muted);margin:4px 0 0}
code{font-family:ui-monospace,'Cascadia Mono',Menlo,Consolas,monospace;font-size:13px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-top:24px}
.stat{background:var(--panel);border-radius:14px;padding:14px 16px}.stat b{display:block;font-size:28px}.stat span{color:var(--muted);font-size:13px}
svg{width:100%;height:auto;display:block}.cell{stroke:var(--bg);stroke-width:2}.cell-label{font-size:13px;fill:#0f172a;font-family:ui-monospace,Menlo,Consolas,monospace}.cell-value{font-size:13px;font-weight:700;fill:#0f172a}
.grid{stroke:var(--line)}.axis{font-size:12px;fill:var(--muted)}.line{fill:none;stroke-width:2.5}.line.coverage{stroke:var(--accent)}.line.baseline{stroke:var(--muted);stroke-dasharray:6 5}
.legend{color:var(--muted);font-size:13px}.key{display:inline-block;width:18px;height:3px;vertical-align:middle;margin:0 6px 0 12px}.key.coverage{background:var(--accent)}.key.baseline{background:var(--muted)}
.scale{display:flex;gap:14px;color:var(--muted);font-size:13px;margin-top:8px}.scale i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.bars{list-style:none;padding:0;margin:0}.bars li{display:grid;grid-template-columns:140px 1fr 170px;gap:12px;align-items:center;margin:6px 0}.bar{background:var(--panel);border-radius:6px;height:12px;overflow:hidden}.bar span{display:block;height:100%;background:var(--accent)}.bar-value{color:var(--muted);font-size:13px}
.filters{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin-bottom:10px}.filters label{display:flex;flex-direction:column;font-size:12px;color:var(--muted)}
input,select,button{font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:5px 8px}#shown{color:var(--muted);font-size:13px;margin-left:auto}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:12px;color:var(--muted);font-weight:600}th[data-sort]{cursor:pointer}.num{text-align:right;font-variant-numeric:tabular-nums}
.empty{color:var(--muted)}footer{margin-top:48px;color:var(--muted);font-size:13px}
@media print{:root,:root[data-theme=dark]{--bg:#fff;--panel:#f5f6fb;--text:#000;--muted:#444;--line:#ccc;--accent:#4f46e5}#theme,.filters{display:none}tr[hidden]{display:table-row}h2{break-after:avoid}svg,table{break-inside:avoid}}
`;

const SCRIPT = `
(function () {
  var root = document.documentElement;
  var toggle = document.getElementById('theme');
  function dark() { return root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; }
  function label() { toggle.textContent = dark() ? 'Light theme' : 'Dark theme'; }
  toggle.addEventListener('click', function () { root.dataset.theme = dark() ? 'light' : 'dark'; label(); });
  label();
  var table = document.getElementById('hotspots');
  if (!table) return;
  var body = table.tBodies[0];
  var rows = Array.prototype.slice.call(body.rows);
  var q = document.getElementById('q'), state = document.getElementById('state'), min = document.getElementById('min'), shown = document.getElementById('shown');
  function apply() {
    var text = q.value.trim().toLowerCase(), s = state.value, m = parseFloat(min.value) || 0, n = 0;
    rows.forEach(function (r) {
      var ok = (!text || r.dataset.text.indexOf(text) !== -1) && (!s || r.dataset.state === s) && parseFloat(r.dataset.debt) >= m;
      r.hidden = !ok; if (ok) n++;
    });
    shown.textContent = n + ' of ' + rows.length;
  }
  [q, state, min].forEach(function (el) { el.addEventListener('input', apply); });
  var order = {};
  Array.prototype.forEach.call(table.tHead.rows[0].cells, function (th) {
    var key = th.dataset.sort; if (!key) return;
    th.addEventListener('click', function () {
      order[key] = !order[key];
      var dir = order[key] ? 1 : -1;
      rows.sort(function (a, b) { return dir * (parseFloat(a.dataset[key]) - parseFloat(b.dataset[key])); });
      rows.forEach(function (r) { body.appendChild(r); });
    });
  });
})();
`;

/** The report as one HTML document. */
export function renderReport(data: ReportData): string {
  const change =
    data.weeklyChange === null
      ? '—'
      : `${data.weeklyChange >= 0 ? '+' : '−'}${Math.abs(data.weeklyChange * 100).toFixed(1)} pts`;
  const stat = (value: string, label: string) =>
    `<div class="stat"><b>${value}</b><span>${label}</span></div>`;
  const scale = [
    ['red', 'under 40%'],
    ['orange', '40–59%'],
    ['yellowgreen', '60–79%'],
    ['brightgreen', '80% or more'],
    ['none', 'no data'],
  ]
    .map(([c, t]) => `<span><i style="background:var(--${c})"></i>${t}</span>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${esc(`naur report: ${data.repo}`)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header>
<div><h1>${esc(data.repo)}</h1><p class="sub">Understanding coverage, measured by naur on ${esc(data.at.slice(0, 10))}</p></div>
<button id="theme" type="button">Theme</button>
</header>
<section class="stats">
${stat(pct(data.coverage), 'understanding coverage')}
${stat(pct(data.baseline), 'human baseline')}
${stat(change, 'this week')}
${stat(`${data.streakDays}`, data.streakDays === 1 ? 'day streak' : 'days streak')}
${stat(percentText(data.agentShare), 'written by agents')}
${stat(percentText(data.highConfidenceShare), 'attribution confidence: high')}
</section>
<h2>Where the risk is</h2>
<p class="sub">Each folder is sized by its risk (weight × agent share) and coloured by how much of it you understand.</p>
${treemap(data.directories)}
<div class="scale">${scale}</div>
<h2>Hotspots</h2>
<p class="sub">Agent-written functions, highest understanding debt (risk × what you have forgotten) first.</p>
${hotspotTable(data.hotspots, data.hotspotTotal)}
<h2>Coverage over time</h2>
${historyChart(data.history)}
<h2>Agent-written code by tool</h2>
${agentBars(data.agents)}
<h2>Team</h2>
${teamSection(data.team)}
<footer>${data.regions.agent} agent, ${data.regions.mixed} mixed and ${data.regions.human} human regions. Made by naur. This file loads nothing from the network.</footer>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
