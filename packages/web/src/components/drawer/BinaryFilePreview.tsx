import { SafeImage } from '../common/SafeImage';
import { PdfViewer } from './PdfViewer';

export interface BinaryFilePreviewProps {
  mimeType: string;
  /** A URL that serves the raw bytes. */
  url?: string;
  /** The raw bytes as base64, when they arrive inside a JSON response. */
  base64?: string;
  /** The file name, used as the label and the image alt text. */
  label: string;
}

/** Decodes a base64 payload into the bytes a PDF parser can read. */
function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Renders a binary file the console can show: an image opens in the zoom
 * lightbox, a PDF is rendered page by page.
 */
export function BinaryFilePreview({ mimeType, url, base64, label }: BinaryFilePreviewProps) {
  if (mimeType === 'application/pdf') {
    if (!url && !base64) return null;
    return (
      <PdfViewer
        src={url ?? base64ToBytes(base64 ?? '')}
        title={label}
      />
    );
  }

  const src = url ?? (base64 ? `data:${mimeType};base64,${base64}` : '');
  if (!src) return null;
  return (
    <div className="overflow-auto rounded-2xl bg-surface-container p-3 text-center">
      <SafeImage
        src={src}
        alt={label}
        lazy
        zoomable
        className="mx-auto max-w-full rounded transition-transform"
      />
    </div>
  );
}
