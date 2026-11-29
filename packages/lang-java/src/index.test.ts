import { describe, expect, it } from 'vitest';
import { packageName } from './index.ts';

describe('@naur/lang-java', () => {
  it('exposes its package name', () => {
    expect(packageName).toBe('@naur/lang-java');
  });
});
