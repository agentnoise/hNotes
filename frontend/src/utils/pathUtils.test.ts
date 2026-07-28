import { describe, it, expect } from 'vitest';
import {
  isWindowsPath,
  pathSeparator,
  joinPath,
  basename,
  isAbsolutePath,
  pathBreadcrumbs,
} from './pathUtils';

describe('isWindowsPath', () => {
  it('detects drive-letter and backslash paths', () => {
    expect(isWindowsPath('C:\\Users\\You')).toBe(true);
    expect(isWindowsPath('C:/Users/You')).toBe(true);
    expect(isWindowsPath('\\\\server\\share')).toBe(true);
  });
  it('treats POSIX paths as non-Windows', () => {
    expect(isWindowsPath('/home/user/notes')).toBe(false);
    expect(isWindowsPath('/')).toBe(false);
  });
});

describe('pathSeparator', () => {
  it('returns the platform separator', () => {
    expect(pathSeparator('C:\\Users')).toBe('\\');
    expect(pathSeparator('/home/user')).toBe('/');
  });
});

describe('joinPath', () => {
  it('joins with the base separator', () => {
    expect(joinPath('/home/user', 'notes')).toBe('/home/user/notes');
    expect(joinPath('C:\\Users\\You', 'notes')).toBe('C:\\Users\\You\\notes');
  });
  it('does not double the separator', () => {
    expect(joinPath('/home/user/', 'notes')).toBe('/home/user/notes');
    expect(joinPath('C:\\', 'Users')).toBe('C:\\Users');
  });
});

describe('basename', () => {
  it('returns the final segment for both platforms', () => {
    expect(basename('/home/user/MyNotes')).toBe('MyNotes');
    expect(basename('C:\\Users\\You\\MyNotes')).toBe('MyNotes');
  });
  it('ignores trailing separators', () => {
    expect(basename('/home/user/MyNotes/')).toBe('MyNotes');
    expect(basename('C:\\Users\\You\\MyNotes\\')).toBe('MyNotes');
  });
  it('handles a drive/root segment', () => {
    expect(basename('C:\\')).toBe('C:');
  });
});

describe('isAbsolutePath', () => {
  it('accepts POSIX and Windows absolute paths', () => {
    expect(isAbsolutePath('/home/user')).toBe(true);
    expect(isAbsolutePath('C:\\Users\\You')).toBe(true);
    expect(isAbsolutePath('C:/Users/You')).toBe(true);
    expect(isAbsolutePath('\\\\server\\share')).toBe(true);
  });
  it('rejects relative paths', () => {
    expect(isAbsolutePath('notes')).toBe(false);
    expect(isAbsolutePath('./notes')).toBe(false);
    expect(isAbsolutePath('C:')).toBe(false);
  });
});

describe('pathBreadcrumbs', () => {
  it('builds POSIX breadcrumbs anchored at root', () => {
    expect(pathBreadcrumbs('/home/user')).toEqual([
      { label: '/', path: '/' },
      { label: 'home', path: '/home' },
      { label: 'user', path: '/home/user' },
    ]);
  });
  it('builds Windows breadcrumbs anchored at the drive', () => {
    expect(pathBreadcrumbs('C:\\Users\\You')).toEqual([
      { label: 'C:', path: 'C:\\' },
      { label: 'Users', path: 'C:\\Users' },
      { label: 'You', path: 'C:\\Users\\You' },
    ]);
  });
  it('returns empty for an empty path', () => {
    expect(pathBreadcrumbs('')).toEqual([]);
  });
});
