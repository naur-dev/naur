import { describe, expect, it } from 'vitest';
import { packageName } from './index.ts';

describe('@naur/lang-rust', () => {
  it('exposes its package name', () => {
    expect(packageName).toBe('@naur/lang-rust');
  });
});
