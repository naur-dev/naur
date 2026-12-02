import { describe, expect, it } from 'vitest';
import { addTax } from './tax';

describe('addTax', () => {
  it('adds the tax', () => {
    expect(addTax(100, 0.2)).toBe(120);
  });
  it('adds nothing for no rate', () => {
    expect(addTax(100, 0)).toBe(100);
  });
});
