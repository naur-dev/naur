import { describe, expect, it } from 'vitest';
import { packageName } from './index.ts';

describe('@naur/github-action', () => {
  it('exposes its package name', () => {
    expect(packageName).toBe('@naur/github-action');
  });
});
