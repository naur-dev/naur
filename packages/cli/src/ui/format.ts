// Text for the drill screens (spec section 15.2). Pure, shared by the ink UI and --plain.
import type { DrillType } from '@naur/core';
import stringWidth from 'string-width';

export const TYPE_NAMES: Record<DrillType, string> = {
  'spot-bug': 'spot the bug',
  'call-path': 'call path',
  'predict-output': 'predict the output',
  explain: 'explain it',
};

/** 0.41 → "41.0%"; null → "–". */
export function percent(value: number | null): string {
  return value === null ? '–' : `${(value * 100).toFixed(1)}%`;
}

/** 0.024 → "+2.4%", -0.01 → "−1.0%", 0 → "±0.0%". */
export function signedPercent(value: number): string {
  const text = `${(Math.abs(value) * 100).toFixed(1)}%`;
  if (text === '0.0%') return '±0.0%';
  return `${value > 0 ? '+' : '−'}${text}`;
}

/** Milliseconds as m:ss. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Answer time: "18 s", "1 min 5 s". */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** When a card is next due, from now: "tomorrow", "in 4 days", "in 3 months". */
export function dueIn(due: Date, now: Date): string {
  const days = Math.round((due.getTime() - now.getTime()) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days < 45) return `in ${days} days`;
  const months = Math.round(days / 30);
  if (months < 18) return `in ${months} months`;
  return `in ${Math.round(days / 365)} years`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** How many terminal columns text takes (wide CJK and emoji count as two). */
export function width(text: string): number {
  return stringWidth(text);
}

/** Cuts text to `columns` terminal columns, ending with "…" when cut. */
export function fit(text: string, columns: number): string {
  if (columns <= 0) return '';
  if (stringWidth(text) <= columns) return text;
  let out = '';
  let used = 0;
  for (const ch of text) {
    const w = stringWidth(ch);
    if (used + w > columns - 1) break;
    out += ch;
    used += w;
  }
  return `${out}…`;
}

/**
 * Text wrapped to `columns` terminal columns at spaces (a word longer than a line is split),
 * every line after the first starting with `indent`. Leading spaces stay on the first line.
 * Nothing is cut.
 */
export function wrap(text: string, columns: number, indent = ''): string[] {
  const lead = /^ */.exec(text)?.[0] ?? '';
  const lines: string[] = [];
  let line = '';
  const room = () => columns - stringWidth(lines.length === 0 ? lead : indent);
  const push = () => {
    lines.push(lines.length === 0 ? `${lead}${line}` : `${indent}${line}`);
    line = '';
  };
  for (const word of text.slice(lead.length).split(' ')) {
    const candidate = line === '' ? word : `${line} ${word}`;
    if (stringWidth(candidate) <= room()) {
      line = candidate;
      continue;
    }
    if (line !== '') push();
    let rest = word;
    while (stringWidth(rest) > room()) {
      let piece = '';
      for (const ch of rest) {
        if (stringWidth(piece + ch) > room()) break;
        piece += ch;
      }
      if (piece === '') break;
      line = piece;
      push();
      rest = rest.slice(piece.length);
    }
    line = rest;
  }
  if (line !== '' || lines.length === 0) push();
  return lines;
}

/** Tabs as spaces (2 per level), so widths are what the terminal shows. */
export function untab(line: string): string {
  return line.replace(/\t/g, '  ');
}

/** 6 → "6-day streak", 0 → "no streak yet". */
export function streakText(days: number): string {
  return days === 0 ? 'no streak yet' : `${days}-day streak`;
}
