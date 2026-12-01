/**
 * Recognising a link that points at a file on the machine the console runs on.
 *
 * The agent answers with links like `file:///Users/me/project/src/index.ts` or
 * `src/index.ts#L42`. Following those in the browser opens an empty tab, so
 * the console intercepts them and drives the directory tree instead.
 */

export interface LocalFileTarget {
  /** The path the link points at, exactly as the link wrote it. */
  path: string;
  /** The first line the link asks for. */
  startLine?: number;
  /** The last line the link asks for. */
  endLine?: number;
}

const LINE_ANCHOR = /^L(\d+)(?:-L?(\d+))?$/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_DRIVE = /^[a-z]:[\\/]/i;

/** Splits the `#L10-L20` part off a link and reads the line range out of it. */
function splitAnchor(href: string): {
  path: string;
  startLine?: number;
  endLine?: number;
} {
  const hashIndex = href.indexOf('#');
  if (hashIndex === -1) return { path: href };
  const path = href.slice(0, hashIndex);
  const match = LINE_ANCHOR.exec(href.slice(hashIndex + 1));
  if (!match) return { path };
  const startLine = Number(match[1]);
  const endLine = match[2] ? Number(match[2]) : undefined;
  return { path, startLine, endLine };
}

/**
 * Reads a link and tells whether it points at a local file.
 *
 * A link to the console's own origin counts as local when it is not an API
 * route: the agent sometimes writes the path of a file it just touched as a
 * link on the service it is talking to. Everything on the internet stays a
 * normal link.
 */
export function parseLocalFileTarget(href: string, origin: string): LocalFileTarget | null {
  const trimmed = href.trim();
  if (!trimmed) return null;

  const { path, startLine, endLine } = splitAnchor(trimmed);
  if (!path) return null;

  if (path.startsWith('file://')) {
    let filePath = decodeURIComponent(path.slice('file://'.length));
    // file:///C:/x is the drive C, file:///Users/x is a POSIX path.
    if (/^\/[a-z]:/i.test(filePath)) filePath = filePath.slice(1);
    return { path: filePath, startLine, endLine };
  }

  // A Windows drive path looks like a scheme ("C:"), so it is checked first.
  if (WINDOWS_DRIVE.test(path)) {
    return { path, startLine, endLine };
  }

  if (SCHEME.test(path)) {
    let url: URL;
    try {
      url = new URL(path);
    } catch {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (origin && url.origin !== origin) return null;
    if (url.pathname.startsWith('/api/')) return null;
    return { path: decodeURIComponent(url.pathname), startLine, endLine };
  }

  // A protocol relative link points at another host.
  if (path.startsWith('//')) return null;

  // An absolute POSIX path, a Windows drive path or a path relative to the
  // workspace: all of them are files of this project.
  return { path, startLine, endLine };
}

/**
 * Normalizes a path for comparison: the same file can be written with either
 * separator and with a different case on a case-insensitive file system.
 */
export function normalizePathForCompare(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/**
 * Finds the root a path belongs to and the path relative to that root.
 *
 * Returns null when the path lies outside every root, which is the case the
 * console has to report instead of jumping somewhere else.
 */
export function resolveAgainstRoots(
  targetPath: string,
  roots: Array<{ index: number; path: string }>,
): { rootIndex: number; relativePath: string } | null {
  const normalized = normalizePathForCompare(targetPath);
  let best: { rootIndex: number; relativePath: string } | null = null;

  for (const root of roots) {
    const rootPath = normalizePathForCompare(root.path);
    if (normalized === rootPath) {
      if (!best) best = { rootIndex: root.index, relativePath: '' };
      continue;
    }
    if (!normalized.startsWith(`${rootPath}/`)) continue;
    const relativePath = targetPath.slice(root.path.length).replace(/^[\\/]+/, '');
    if (!best || relativePath.length < best.relativePath.length) {
      best = { rootIndex: root.index, relativePath };
    }
  }
  return best;
}
