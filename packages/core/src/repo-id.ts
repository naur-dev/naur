// Repository identity and the personal data folder (spec section 12.1).
import { posix, win32 } from 'node:path';
import { sha1 } from './hash.ts';

/**
 * Normalises a git remote URL so every form of the same repository (SSH, HTTPS, git://,
 * with or without credentials or ".git") gives the same string: "host/path". The host is
 * lower-cased; the path keeps its case.
 */
export function normaliseRemoteUrl(url: string): string {
  let u = url.trim().replace(/\\/g, '/');
  if (!u) return '';
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(u);
  if (scheme) {
    u = u.slice(scheme[0].length);
    u = u.replace(/^[^@/]*@/, ''); // credentials or user
    u = u.replace(/^([^/:]+):\d+\//, '$1/'); // port
    u = u.replace(/^[^/]+/, (host) => host.toLowerCase());
  } else {
    // scp-like "user@host:path", but not a Windows drive like "C:/repos".
    const scp = /^(?:[^@/]+@)?([^/:]+):(?!\/)(.+)$/.exec(u);
    if (scp && (scp[1] ?? '').length > 1) u = `${(scp[1] ?? '').toLowerCase()}/${scp[2]}`;
  }
  return u.replace(/\/+$/, '').replace(/\.git$/i, '');
}

/** repo-id = sha1(first commit SHA + normalised remote URL), so clones share progress. */
export function repoId(firstCommitSha: string, remoteUrl: string | undefined): string {
  return sha1(`${firstCommitSha}${remoteUrl ? normaliseRemoteUrl(remoteUrl) : ''}`);
}

/** The platform facts dataDir needs. Passed in, so core stays free of I/O. */
export interface PlatformInfo {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
}

/** The OS data folder for naur: XDG on Linux, Application Support on macOS, LOCALAPPDATA on Windows. */
export function dataDir(info: PlatformInfo): string {
  if (info.platform === 'win32') {
    return win32.join(info.env.LOCALAPPDATA || win32.join(info.home, 'AppData', 'Local'), 'naur');
  }
  if (info.platform === 'darwin') {
    return posix.join(info.home, 'Library', 'Application Support', 'naur');
  }
  const xdg = info.env.XDG_DATA_HOME;
  return posix.join(
    xdg && posix.isAbsolute(xdg) ? xdg : posix.join(info.home, '.local', 'share'),
    'naur',
  );
}

/** <data-dir>/naur/<repo-id>: personal learning data, never inside the repository. */
export function repoDataDir(id: string, info: PlatformInfo): string {
  const dir = dataDir(info);
  return info.platform === 'win32' ? win32.join(dir, id) : posix.join(dir, id);
}
