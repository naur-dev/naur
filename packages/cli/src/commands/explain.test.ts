import { describe, expect, it } from 'vitest';
import { CliError } from '../errors.ts';
import type { MeasuredRegion } from '../measure/index.ts';
import { findRegion } from './explain.ts';

const r = (id: string, file: string, name: string) =>
  ({ id, file, name, qualifiedName: name }) as MeasuredRegion;
const regions = [
  r('a1b2c3d4e5f6', 'src/cart.ts', 'priceOf'),
  r('ffee00112233', 'src/cart.ts', 'refund'),
  r('99887766aabb', 'src/admin/cart.ts', 'refund'),
];

describe('naur explain: which function', () => {
  it('takes an ID, an ID prefix, file:function or a unique name', () => {
    expect(findRegion(regions, 'a1b2c3d4e5f6').name).toBe('priceOf');
    expect(findRegion(regions, 'a1b2c3').name).toBe('priceOf');
    expect(findRegion(regions, 'priceOf').id).toBe('a1b2c3d4e5f6');
    expect(findRegion(regions, 'admin/cart.ts:refund').id).toBe('99887766aabb');
    expect(findRegion(regions, 'src\\cart.ts:refund').id).toBe('ffee00112233');
  });

  it('says what to do when a name is ambiguous or unknown', () => {
    expect(() => findRegion(regions, 'refund')).toThrow(/matches 2 functions/);
    expect(() => findRegion(regions, 'nope')).toThrow(CliError);
  });
});
