import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  cmdLine,
  findProgram,
  nodePackageBin,
  runProcess,
  UnsafeArgumentError,
} from './process.ts';

const work = mkdtempSync(join(tmpdir(), 'naur-process-test-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('finding programs', () => {
  it('searches PATH, with PATHEXT on Windows, and accepts paths', async () => {
    const bin = join(work, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'mvn.cmd'), '@echo off\n');
    writeFileSync(join(bin, 'cargo'), '#!/bin/sh\n');
    expect(await findProgram('mvn', { Path: bin, PATHEXT: '.EXE;.CMD' }, 'win32')).toBe(
      join(bin, 'mvn.cmd'),
    );
    expect(await findProgram('cargo', { PATH: bin }, 'linux')).toBe(join(bin, 'cargo'));
    expect(await findProgram('missing', { PATH: bin }, 'linux')).toBeUndefined();
    expect(await findProgram(join(bin, 'cargo'), {}, 'linux')).toBe(join(bin, 'cargo'));
  });

  it("reads a package's bin from node_modules, validating the manifest", async () => {
    const pkg = join(work, 'node_modules', 'vitest');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ bin: { vitest: 'vitest.mjs' } }));
    expect(await nodePackageBin(work, 'vitest')).toBe(join(pkg, 'vitest.mjs'));
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ bin: 42 }));
    expect(await nodePackageBin(work, 'vitest')).toBeUndefined();
    expect(await nodePackageBin(work, 'jest')).toBeUndefined();
  });
});

describe('cmd.exe command lines (for .cmd and .bat tools)', () => {
  it('quotes paths with spaces and refuses characters cmd.exe would interpret', () => {
    expect(cmdLine('C:\\Program Files\\mvn.cmd', ['-q', 'test'])).toBe(
      '""C:\\Program Files\\mvn.cmd" -q test"',
    );
    for (const bad of ['-Dx="a"', '%PATH%', 'a&calc', 'a|b', 'a>b', 'a^b', 'a!b']) {
      expect(() => cmdLine('mvn.cmd', [bad])).toThrow(UnsafeArgumentError);
    }
  });
});

describe('running processes', () => {
  const node = process.execPath;

  it('captures output, decoding characters split across chunks', async () => {
    // "é" is two bytes; writing them in separate chunks must still give "é".
    const script =
      'process.stdout.write(Buffer.from([0xc3])); setTimeout(() => process.stdout.write(Buffer.from([0xa9, 0x0a])), 50);';
    const result = await runProcess(node, ['-e', script], {
      cwd: work,
      env: process.env,
      timeoutMs: 10_000,
    });
    expect(result.stdout).toBe('é\n');
    expect(result.exitCode).toBe(0);
  });

  it('kills the whole process tree on timeout', async () => {
    const marker = join(work, 'grandchild-survived');
    // The child starts a grandchild that writes a file after 3 s; both must die at the timeout.
    const grandchild = `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(marker)}, 'x'), 3000)`;
    const child = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' }); setInterval(() => {}, 1000);`;
    const result = await runProcess(node, ['-e', child], {
      cwd: work,
      env: process.env,
      timeoutMs: 800,
    });
    expect(result.timedOut).toBe(true);
    await new Promise((r) => setTimeout(r, 3500));
    expect(existsSync(marker)).toBe(false);
  }, 15_000);

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    const running = runProcess(node, ['-e', 'setInterval(() => {}, 1000)'], {
      cwd: work,
      env: process.env,
      timeoutMs: 30_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 300);
    const result = await running;
    expect(result.aborted).toBe(true);
    expect(result.timedOut).toBe(false);
  }, 15_000);
});
