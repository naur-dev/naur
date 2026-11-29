import { describe, expect, it } from 'vitest';
import { sha1 } from './hash.ts';
import { dataDir, normaliseRemoteUrl, repoDataDir, repoId } from './repo-id.ts';

describe('normaliseRemoteUrl', () => {
  it('gives the same result for SSH, HTTPS and git URLs of one repository', () => {
    const forms = [
      'git@github.com:naur-dev/naur.git',
      'https://github.com/naur-dev/naur.git',
      'https://github.com/naur-dev/naur',
      'https://user:token@GitHub.com/naur-dev/naur/',
      'ssh://git@github.com/naur-dev/naur.git',
      'ssh://git@github.com:22/naur-dev/naur.git',
      'git://github.com/naur-dev/naur.git',
    ];
    for (const url of forms) expect(normaliseRemoteUrl(url), url).toBe('github.com/naur-dev/naur');
  });

  it('keeps the path case and handles local paths', () => {
    expect(normaliseRemoteUrl('https://gitlab.com/Group/Sub/Repo.git')).toBe(
      'gitlab.com/Group/Sub/Repo',
    );
    expect(normaliseRemoteUrl('C:\\repos\\naur.git')).toBe('C:/repos/naur');
    expect(normaliseRemoteUrl('/srv/git/naur.git/')).toBe('/srv/git/naur');
    expect(normaliseRemoteUrl('  ')).toBe('');
  });
});

describe('repoId (spec section 12.1)', () => {
  it('is sha1(first commit SHA + normalised remote URL)', () => {
    const first = 'a'.repeat(40);
    expect(repoId(first, 'git@github.com:naur-dev/naur.git')).toBe(
      sha1(`${first}github.com/naur-dev/naur`),
    );
    expect(repoId(first, 'git@github.com:naur-dev/naur.git')).toBe(
      repoId(first, 'https://github.com/naur-dev/naur'),
    );
    expect(repoId(first, undefined)).toBe(sha1(first));
  });
});

describe('dataDir', () => {
  it('follows XDG on Linux', () => {
    expect(dataDir({ platform: 'linux', env: {}, home: '/home/a' })).toBe(
      '/home/a/.local/share/naur',
    );
    expect(dataDir({ platform: 'linux', env: { XDG_DATA_HOME: '/data' }, home: '/home/a' })).toBe(
      '/data/naur',
    );
    // A relative XDG_DATA_HOME is invalid by the XDG spec and is ignored.
    expect(dataDir({ platform: 'linux', env: { XDG_DATA_HOME: 'rel' }, home: '/home/a' })).toBe(
      '/home/a/.local/share/naur',
    );
  });

  it('uses Application Support on macOS and LOCALAPPDATA on Windows', () => {
    expect(dataDir({ platform: 'darwin', env: {}, home: '/Users/a' })).toBe(
      '/Users/a/Library/Application Support/naur',
    );
    expect(
      dataDir({
        platform: 'win32',
        env: { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' },
        home: 'C:\\Users\\a',
      }),
    ).toBe('C:\\Users\\a\\AppData\\Local\\naur');
    expect(dataDir({ platform: 'win32', env: {}, home: 'C:\\Users\\a' })).toBe(
      'C:\\Users\\a\\AppData\\Local\\naur',
    );
  });

  it('puts each repository in its own folder', () => {
    expect(repoDataDir('abc', { platform: 'linux', env: {}, home: '/h' })).toBe(
      '/h/.local/share/naur/abc',
    );
  });
});
