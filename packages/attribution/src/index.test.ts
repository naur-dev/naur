import { describe, expect, it } from 'vitest';
import { packageName } from './index.ts';

describe('@naur/attribution', () => {
  it('exposes its package name', () => {
    expect(packageName).toBe('@naur/attribution');
  });
});
