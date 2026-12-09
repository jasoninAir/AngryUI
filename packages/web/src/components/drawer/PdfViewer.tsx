import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileWarning, Loader2 } from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useT } from '../../i18n';

/**
 * A rendered page at device pixel ratio 2 of an A4 page is already ~8 MB of
 * canvas, so the scale is capped both by the pixel ratio and by a total
 * pixel budget. A poster-sized page at 2x would otherwise blow past 80 MB
 * and get the tab killed on a phone.
 */
const MAX_CANVAS_PIXELS = 4_000_000;
const MAX_DEVICE_PIXEL_RATIO = 2;

export interface PdfViewerProps {
  /**
   * A URL pdf.js can fetch on its own — it issues range requests, so a large
   * PDF only downloads the pages that are actually looked at — or the raw
   * bytes of the document.
   */
  src: string | Uint8Array;
  /** Shown above the page counter. */
  title?: string;
}

type PdfStatus = 'loading' | 'ready' | 'error';

export function PdfViewer({ src, title }: PdfViewerProps) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const [status, setStatus] = useState<PdfStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [frameWidth, setFrameWidth] = useState(0);

  useEffect(() => {
    // The canvas is laid out at the width of the pane regardless of its
    // backing store, so watching it does not feed back into the render.
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setFrameWidth((prev) => (Math.abs(prev - width) > 1 ? width : prev));
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [status]);

  useEffect(() => {
    let disposed = false;
    let loadingTask: { destroy: () => Promise<void> } | null = null;

    const load = async () => {
      setStatus('loading');
      setError(null);
      setPageCount(0);
      setPage(1);
      try {
        const pdfjs = await import('pdfjs-dist');
        if (disposed) return;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const task = pdfjs.getDocument(
          typeof src === 'string' ? { url: src } : { data: src.slice() },
        );
        loadingTask = task;
        const doc = await task.promise;
        if (disposed) {
          void doc.destroy();
          return;
        }
        docRef.current = doc;
        setPageCount(doc.numPages);
        setStatus('ready');
      } catch (err) {
        if (disposed) return;
        setError(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
    };

    void load();
    return () => {
      disposed = true;
      const doc = docRef.current;
      docRef.current = null;
      void doc?.destroy();
      void loadingTask?.destroy();
    };
  }, [src]);

  useEffect(() => {
    const doc = docRef.current;
    if (!doc || status !== 'ready') return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let pdfPage: PDFPageProxy | null = null;

    const render = async () => {
      pdfPage = await doc.getPage(page);
      if (cancelled) return;
      const base = pdfPage.getViewport({ scale: 1 });
      const ratio = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
      // The page is fitted to the width of the pane and rendered at the
      // device pixel ratio, so it stays sharp without overflowing a phone.
      const width = frameWidth || canvasRef.current?.clientWidth || 0;
      const fitScale = width > 0 ? width / base.width : 1;
      const budgetScale = Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height));
      const scale = Math.max(0.2, Math.min(fitScale * ratio, budgetScale));
      const viewport = pdfPage.getViewport({ scale });
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const context = canvas.getContext('2d');
      if (!context) return;
      renderTask = pdfPage.render({ canvasContext: context, viewport });
      await renderTask.promise;
      if (cancelled) return;
      // Releases the page's decoded resources; it is fetched again if the
      // reader goes back to it.
      pdfPage.cleanup();
    };

    void render().catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : String(err));
    });

    return () => {
      cancelled = true;
      void renderTask?.cancel();
      void pdfPage?.cleanup();
    };
  }, [page, status, frameWidth]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-body-small text-on-surface-variant">
          {title}
        </span>
        {status === 'ready' && pageCount > 0 && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label={t('inspector.pdfPrevPage')}
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="m3-touch m3-state-tonal flex h-8 w-8 items-center justify-center rounded-full bg-surface-container text-on-surface-variant disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="w-20 text-center font-mono text-label-medium text-on-surface-variant">
              {t('inspector.pdfPage', { page, total: pageCount })}
            </span>
            <button
              type="button"
              aria-label={t('inspector.pdfNextPage')}
              disabled={page >= pageCount}
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              className="m3-touch m3-state-tonal flex h-8 w-8 items-center justify-center rounded-full bg-surface-container text-on-surface-variant disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {status === 'loading' && (
        <div className="flex items-center justify-center rounded-2xl bg-surface-container py-12 text-body-small text-on-surface-variant">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
          {t('inspector.pdfLoading')}
        </div>
      )}

      {status === 'error' && (
        <div className="rounded-2xl bg-error-container p-4 text-body-small text-on-error-container">
          <div className="flex items-start gap-2">
            <FileWarning className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <p>{t('inspector.pdfFailed')}</p>
              {error && <p className="mt-1 break-words opacity-80">{error}</p>}
            </div>
          </div>
        </div>
      )}

      {status === 'ready' && (
        <div className="overflow-auto rounded-2xl bg-surface-container p-3">
          <canvas
            ref={canvasRef}
            className="mx-auto rounded bg-white shadow-sm"
            style={{ width: '100%', height: 'auto' }}
          />
        </div>
      )}
    </div>
  );
}
