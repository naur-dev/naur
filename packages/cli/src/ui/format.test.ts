import { describe, expect, it } from 'vitest';
import {
  clock,
  dueIn,
  duration,
  fit,
  percent,
  plural,
  signedPercent,
  streakText,
  untab,
  width,
  wrap,
} from './format.ts';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000);

describe('text for the drill screens', () => {
  it('writes percentages, signed changes and times', () => {
    expect(percent(0.41)).toBe('41.0%');
    expect(percent(null)).toBe('–');
    expect(signedPercent(0.024)).toBe('+2.4%');
    expect(signedPercent(-0.01)).toBe('−1.0%');
    expect(signedPercent(0.0004)).toBe('±0.0%');
    expect(clock(192_000)).toBe('3:12');
    expect(clock(500)).toBe('0:01');
    expect(clock(-5)).toBe('0:00');
    expect(duration(18_400)).toBe('18 s');
    expect(duration(65_000)).toBe('1 min 5 s');
  });

  it('says when a card is next due in words', () => {
    expect(dueIn(inDays(0.2), NOW)).toBe('today');
    expect(dueIn(inDays(1), NOW)).toBe('tomorrow');
    expect(dueIn(inDays(4), NOW)).toBe('in 4 days');
    expect(dueIn(inDays(90), NOW)).toBe('in 3 months');
    expect(dueIn(inDays(800), NOW)).toBe('in 2 years');
  });

  it('counts things and streaks', () => {
    expect(plural(1, 'drill')).toBe('1 drill');
    expect(plural(3, 'drill')).toBe('3 drills');
    expect(streakText(0)).toBe('no streak yet');
    expect(streakText(6)).toBe('6-day streak');
  });

  it('measures, cuts and wraps by terminal columns, wide characters counting two', () => {
    expect(width('abc')).toBe(3);
    expect(width('日本')).toBe(4);
    expect(fit('abcdef', 4)).toBe('abc…');
    expect(fit('abc', 4)).toBe('abc');
    expect(fit('日本語テキスト', 6)).toBe('日本…');
    expect(width(fit('日本語テキスト', 6))).toBeLessThanOrEqual(6);
    expect(fit('abc', 0)).toBe('');
    expect(untab('\tx\t')).toBe('  x  ');
  });

  it('wraps at spaces with an indent, keeps leading spaces, and splits long words', () => {
    expect(wrap(' one two three four', 10, '   ')).toEqual([' one two', '   three', '   four']);
    expect(wrap('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
    expect(wrap('', 10)).toEqual(['']);
    for (const line of wrap('日本語 テキスト を 折り返す テスト です', 8, ' ')) {
      expect(width(line)).toBeLessThanOrEqual(8);
    }
  });
});
