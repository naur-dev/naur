import { describe, expect, it } from 'vitest';
import { claudeProjectFolder, isRelatedPath, normaliseLogPath, relativeToRoot } from './paths.ts';

describe('log paths', () => {
  it('normalises Windows, MSYS, extended, network and POSIX spellings', () => {
    expect(normaliseLogPath('E:\\naur\\naur\\src\\a.ts')).toBe('e:/naur/naur/src/a.ts');
    expect(normaliseLogPath('E:/naur/naur/')).toBe('e:/naur/naur');
    expect(normaliseLogPath('/e/naur/naur/src', true)).toBe('e:/naur/naur/src');
    expect(normaliseLogPath('/e/naur/naur/src')).toBe('/e/naur/naur/src'); // POSIX: an ordinary folder
    expect(normaliseLogPath('/e', true)).toBe('e:/');
    expect(normaliseLogPath('/etc', true)).toBe('/etc');
    expect(normaliseLogPath('\\\\?\\C:\\Users\\dev')).toBe('c:/Users/dev');
    expect(normaliseLogPath('\\\\?\\UNC\\server\\share\\x')).toBe('//server/share/x');
    expect(normaliseLogPath('\\\\server\\share\\x\\')).toBe('//server/share/x');
    expect(normaliseLogPath('/home/dev//repo/')).toBe('/home/dev/repo');
    expect(normaliseLogPath('C:\\')).toBe('c:/');
  });

  it('maps MSYS paths only for Windows roots, and compares POSIX paths case-sensitively on Linux', () => {
    expect(relativeToRoot('/W/repo/a', '/w/repo', 'linux')).toBeUndefined();
    expect(relativeToRoot('/w/repo/a', '/w/repo', 'linux')).toBe('a');
    expect(relativeToRoot('\\\\Server\\Share\\Repo\\a.ts', '//server/share/repo', 'linux')).toBe(
      'a.ts',
    );
  });

  it('gives repo-relative paths, case-insensitively on Windows paths', () => {
    expect(relativeToRoot('E:\\Naur\\Repo\\src\\A.ts', 'e:/naur/repo', 'linux')).toBe('src/A.ts');
    expect(relativeToRoot('/e/naur/repo/src/a.ts', 'E:\\naur\\repo', 'win32')).toBe('src/a.ts');
    expect(relativeToRoot('/home/dev/repo/src/a.ts', '/home/dev/repo', 'linux')).toBe('src/a.ts');
    expect(relativeToRoot('/home/dev/Repo/src/a.ts', '/home/dev/repo', 'linux')).toBeUndefined();
    expect(relativeToRoot('/home/dev/Repo/src/a.ts', '/home/dev/repo', 'darwin')).toBe('src/a.ts');
    expect(relativeToRoot('/home/dev/repo-other/a.ts', '/home/dev/repo', 'linux')).toBeUndefined();
    expect(relativeToRoot('/home/dev/repo', '/home/dev/repo/', 'linux')).toBe('');
  });

  it('relates folders that contain one another', () => {
    expect(isRelatedPath('/w', '/w/repo', 'linux')).toBe(true);
    expect(isRelatedPath('/w/repo/src', '/w/repo', 'linux')).toBe(true);
    expect(isRelatedPath('/w/repo-2', '/w/repo', 'linux')).toBe(false);
  });

  it('encodes working directories like Claude Code does', () => {
    expect(claudeProjectFolder('E:\\naur')).toBe('E--naur');
    expect(claudeProjectFolder('/Users/dev/my.app')).toBe('-Users-dev-my-app');
  });
});
