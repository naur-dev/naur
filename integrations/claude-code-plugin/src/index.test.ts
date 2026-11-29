import { describe, expect, it } from 'vitest';
import { packageName } from './index.ts';

describe('@naur/claude-code-plugin', () => {
  it('exposes its package name', () => {
    expect(packageName).toBe('@naur/claude-code-plugin');
  });
});
