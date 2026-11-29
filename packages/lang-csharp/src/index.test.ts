import { describe, expect, it } from 'vitest';
import { packageName } from './index.ts';

describe('@naur/lang-csharp', () => {
  it('exposes its package name', () => {
    expect(packageName).toBe('@naur/lang-csharp');
  });
});
