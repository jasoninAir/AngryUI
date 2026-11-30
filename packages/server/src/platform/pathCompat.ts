/**
 * Path rules that differ between a POSIX filesystem and NTFS.
 *
 * Windows accepts several spellings that mean something else entirely on
 * Linux: a colon opens an alternate data stream, `CON` is a device, a trailing
 * dot or space is silently dropped, and `C:file` is relative to the current
 * directory of that drive. A path allowlist that compares strings therefore
 * has to normalise all of that first, or a file can be addressed under a name
 * that the allowlist never approved.
 */

/** Names Windows reserves for devices, with or without an extension. */
const RESERVED_DEVICE_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

/** True when a path component names a reserved Windows device. */
export function isReservedDeviceName(segment: string): boolean {
  // `CON.txt` and `CON ` are the device as well: Windows drops the extension
  // and the trailing spaces before it looks at the name.
  const base = segment.split('.')[0] ?? '';
  const trimmed = base.replace(/[ .]+$/, '').toLowerCase();
  return RESERVED_DEVICE_NAMES.has(trimmed);
}

/**
 * True when the path reaches an NTFS alternate data stream.
 *
 * `C:\notes.txt:hidden` is a stream of `notes.txt`, not a file of its own.
 * The colon after the drive letter is the only one that is allowed.
 */
export function hasAlternateDataStream(candidate: string): boolean {
  // Drop the drive letter (`C:`) before looking for further colons.
  const withoutDrive = candidate.replace(/^[a-zA-Z]:/, '');
  return withoutDrive.includes(':');
}

/** True for a drive-relative path such as `C:notes.txt`. */
export function isDriveRelativePath(candidate: string): boolean {
  return /^[a-zA-Z]:(?![\\/])/.test(candidate);
}

/** True for a UNC share (`\\server\share`) or a device path (`\\.\`, `\\?\`). */
export function isUncOrDevicePath(candidate: string): boolean {
  return /^[\\/]{2}[.?\][\\/]/.test(candidate) || /^[\\/]{2}[^\\/]+[\\/]/.test(candidate);
}

/**
 * True when a component ends in a dot or a space.
 *
 * Windows drops both, so `secrets.txt.` and `secrets.txt` are the same file.
 */
export function hasTrailingDotOrSpace(segment: string): boolean {
  return /[. ]$/.test(segment) && segment !== '.' && segment !== '..';
}

/**
 * The key two paths are compared by.
 *
 * Windows compares names case-insensitively and treats `/` and `\` as the
 * same separator, so the comparison has to as well.
 */
export function pathComparisonKey(candidate: string, platform: NodeJS.Platform = process.platform): string {
  // The separator follows the platform being compared for, not the host: a
  // POSIX path is still separated by `/` when the comparison runs on Windows.
  const separator = platform === 'win32' ? '\\' : '/';
  let normalised = candidate;
  if (platform === 'win32') {
    normalised = normalised.replace(/\//g, '\\');
    normalised = normalised.toLowerCase();
  }
  // A trailing separator means the same directory. A drive root (`C:\`) keeps
  // its colon and loses only the separator, so it stays `c:`.
  if (normalised.length > 1 && normalised.endsWith(separator)) {
    normalised = normalised.slice(0, -1);
  }
  return normalised;
}

/**
 * Whether a candidate path lies inside a root.
 *
 * The comparison is done on normalised keys: on Windows a path may be spelled
 * with any case and with either separator, and the root may be a drive root
 * (`C:\`), which must not grow a second separator.
 */
export function isPathWithinRoot(
  candidate: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const key = pathComparisonKey(candidate, platform);
  const rootKey = pathComparisonKey(root, platform);
  if (key === rootKey) return true;
  const separator = platform === 'win32' ? '\\' : '/';
  const prefix = rootKey.endsWith(separator) ? rootKey : rootKey + separator;
  return key.startsWith(prefix);
}

/**
 * The problems found in a path, in the order they should be reported.
 * An empty list means the path is safe to use.
 */
export function pathSafetyProblems(
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (platform !== 'win32') return [];

  const problems: string[] = [];
  if (isDriveRelativePath(candidate)) problems.push('drive-relative path');
  if (isUncOrDevicePath(candidate)) problems.push('UNC or device path');
  if (hasAlternateDataStream(candidate)) problems.push('alternate data stream');
  for (const segment of candidate.split(/[\\/]+/)) {
    if (!segment) continue;
    if (isReservedDeviceName(segment)) problems.push(`reserved device name: ${segment}`);
    else if (hasTrailingDotOrSpace(segment)) problems.push(`trailing dot or space: ${segment}`);
  }
  return problems;
}
