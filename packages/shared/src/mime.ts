/**
 * Extension → MIME type for the file kinds the console can list and preview.
 * Unknown extensions fall back to `text/plain`, which is what the artifact
 * and directory-tree listings report for a file nobody knows how to read.
 */
const MIME_BY_EXT: Record<string, string> = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.ts': 'text/plain',
  '.tsx': 'text/plain',
  '.js': 'text/plain',
  '.jsx': 'text/plain',
  '.py': 'text/plain',
  '.yaml': 'text/plain',
  '.yml': 'text/plain',
  '.css': 'text/css',
  '.html': 'text/html',
  '.pdf': 'application/pdf',
};

/**
 * The binary types the asset endpoint serves. Deliberately narrower than the
 * listing map: only what a browser can render on its own.
 */
const ASSET_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
};

/** The lower-cased extension of a file name, or an empty string when it has none. */
export function fileExtension(fileName: string): string {
  const separator = Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\'));
  const base = fileName.slice(separator + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot).toLowerCase();
}

/** The MIME type of a file, by extension. */
export function mimeTypeForFileName(filePath: string): string {
  return MIME_BY_EXT[fileExtension(filePath)] ?? 'text/plain';
}

/** The MIME type the asset endpoint serves for a file, or undefined when it may not. */
export function assetMimeTypeForFileName(filePath: string): string | undefined {
  return ASSET_MIME_BY_EXT[fileExtension(filePath)];
}

/** True for the image types the artifact panel renders inline. */
export function isRasterImageMime(mimeType: string | undefined): boolean {
  return mimeType === 'image/png' || mimeType === 'image/jpeg' || mimeType === 'image/webp';
}

/** True for the file kinds the client previews as an image or a PDF. */
export function isBinaryPreviewMime(mimeType: string | undefined): boolean {
  if (!mimeType) return false;
  return mimeType.startsWith('image/') || mimeType === 'application/pdf';
}
