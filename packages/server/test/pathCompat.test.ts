import { describe, expect, it } from 'vitest';
import {
  hasAlternateDataStream,
  hasTrailingDotOrSpace,
  isDriveRelativePath,
  isPathWithinRoot,
  isReservedDeviceName,
  isUncOrDevicePath,
  pathComparisonKey,
  pathSafetyProblems,
} from '../src/platform/pathCompat.js';

const WIN = 'win32' as const;

describe('isReservedDeviceName', () => {
  it('recognises the reserved devices', () => {
    for (const name of ['CON', 'con', 'PRN', 'AUX', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9']) {
      expect(isReservedDeviceName(name)).toBe(true);
    }
  });

  it('recognises a device with an extension or trailing spaces', () => {
    expect(isReservedDeviceName('CON.txt')).toBe(true);
    expect(isReservedDeviceName('con ')).toBe(true);
    expect(isReservedDeviceName('nul.log')).toBe(true);
  });

  it('leaves ordinary names alone', () => {
    for (const name of ['notes.txt', 'console', 'com10', 'lpt0', 'data', 'a.txt']) {
      expect(isReservedDeviceName(name)).toBe(false);
    }
  });
});

describe('hasAlternateDataStream', () => {
  it('spots a stream on a file', () => {
    expect(hasAlternateDataStream('C:\\notes.txt:hidden')).toBe(true);
    expect(hasAlternateDataStream('C:\\dir\\file.md:stream')).toBe(true);
  });

  it('allows the colon of the drive letter', () => {
    expect(hasAlternateDataStream('C:\\notes.txt')).toBe(false);
  });
});

describe('isDriveRelativePath', () => {
  it('spots a path relative to the drive', () => {
    expect(isDriveRelativePath('C:notes.txt')).toBe(true);
  });

  it('allows an absolute path', () => {
    expect(isDriveRelativePath('C:\\notes.txt')).toBe(false);
  });
});

describe('isUncOrDevicePath', () => {
  it('spots UNC shares and device paths', () => {
    expect(isUncOrDevicePath('\\\\server\\share\\file.txt')).toBe(true);
    expect(isUncOrDevicePath('\\\\.\\PhysicalDrive0')).toBe(true);
    expect(isUncOrDevicePath('\\\\?\\C:\\notes.txt')).toBe(true);
  });

  it('allows ordinary paths', () => {
    expect(isUncOrDevicePath('C:\\notes.txt')).toBe(false);
    expect(isUncOrDevicePath('/home/bob/notes.txt')).toBe(false);
  });
});

describe('hasTrailingDotOrSpace', () => {
  it('spots the spellings Windows silently rewrites', () => {
    expect(hasTrailingDotOrSpace('notes.txt.')).toBe(true);
    expect(hasTrailingDotOrSpace('notes.txt ')).toBe(true);
  });

  it('allows the relative markers', () => {
    expect(hasTrailingDotOrSpace('.')).toBe(false);
    expect(hasTrailingDotOrSpace('..')).toBe(false);
    expect(hasTrailingDotOrSpace('notes.txt')).toBe(false);
  });
});

describe('pathComparisonKey', () => {
  it('folds case and separators on Windows', () => {
    expect(pathComparisonKey('C:\\Users\\Bob\\Project', WIN)).toBe('c:\\users\\bob\\project');
    expect(pathComparisonKey('C:/Users/Bob/Project', WIN)).toBe('c:\\users\\bob\\project');
  });

  it('leaves POSIX paths alone', () => {
    expect(pathComparisonKey('/Users/Bob/Project', 'linux')).toBe('/Users/Bob/Project');
  });

  it('drops a trailing separator', () => {
    expect(pathComparisonKey('C:\\Users\\Bob\\', WIN)).toBe('c:\\users\\bob');
  });
});

describe('isPathWithinRoot', () => {
  it('accepts a path under the root', () => {
    expect(isPathWithinRoot('C:\\Users\\Bob\\file.txt', 'C:\\Users\\Bob', WIN)).toBe(true);
  });

  it('accepts a path under a drive root', () => {
    // The root is `C:\`, which must not grow a second separator.
    expect(isPathWithinRoot('C:\\Users\\Bob\\file.txt', 'C:\\', WIN)).toBe(true);
  });

  it('accepts a path spelled with a different case or separator', () => {
    expect(isPathWithinRoot('c:\\users\\bob\\file.txt', 'C:\\Users\\Bob', WIN)).toBe(true);
    expect(isPathWithinRoot('C:\\Users\\Bob\\file.txt', 'C:/Users/Bob', WIN)).toBe(true);
  });

  it('rejects a path outside the root', () => {
    expect(isPathWithinRoot('C:\\Users\\Other\\file.txt', 'C:\\Users\\Bob', WIN)).toBe(false);
    expect(isPathWithinRoot('C:\\Users\\BobX\\file.txt', 'C:\\Users\\Bob', WIN)).toBe(false);
  });

  it('keeps POSIX comparison exact', () => {
    expect(isPathWithinRoot('/home/bob/file.txt', '/home/bob', 'linux')).toBe(true);
    expect(isPathWithinRoot('/home/bobX/file.txt', '/home/bob', 'linux')).toBe(false);
  });
});

describe('pathSafetyProblems', () => {
  it('finds every kind of trick', () => {
    expect(pathSafetyProblems('C:\\notes.txt:hidden', WIN)).toContain('alternate data stream');
    expect(pathSafetyProblems('C:\\notes\\CON', WIN)).toContain('reserved device name: CON');
    expect(pathSafetyProblems('C:\\notes\\secrets.txt.', WIN)).toContain('trailing dot or space: secrets.txt.');
    expect(pathSafetyProblems('C:notes.txt', WIN)).toContain('drive-relative path');
    expect(pathSafetyProblems('\\\\server\\share\\f.txt', WIN)).toContain('UNC or device path');
  });

  it('accepts an ordinary path', () => {
    expect(pathSafetyProblems('C:\\Users\\Bob\\notes.txt', WIN)).toEqual([]);
  });

  it('does not judge POSIX paths by Windows rules', () => {
    expect(pathSafetyProblems('/home/bob/notes.txt', 'linux')).toEqual([]);
    expect(pathSafetyProblems('/home/bob/weird:name.txt', 'linux')).toEqual([]);
  });
});
