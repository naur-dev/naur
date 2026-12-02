import { describe, expect, it } from 'vitest';
import { clamp, total } from './calc.js';

describe('clamp', () => {
  it('keeps values inside the range', () => {
    expect(clamp(5, 1, 10)).toBe(5);
  });
  it('raises values below the range', () => {
    expect(clamp(-3, 1, 10)).toBe(1);
  });
  it('lowers values above the range', () => {
    expect(clamp(42, 1, 10)).toBe(10);
  });
});

describe('total', () => {
  it('adds prices', () => {
    expect(total([1, 2, 3])).toBe(6);
  });
  it('is zero for no prices', () => {
    expect(total([])).toBe(0);
  });
});
