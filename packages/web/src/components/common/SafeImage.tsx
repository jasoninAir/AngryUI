import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useT } from '../../i18n';

export interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
  /** Hover/focus hint, shown by the app's tooltip layer. */
  tip?: string;
  style?: CSSProperties;
  /** Intrinsic size when it is known upfront (the logo, fixed thumbnails). */
  width?: number;
  height?: number;
  /** Off-screen images should not compete with the ones in view. */
  lazy?: boolean;
  /** Allows clicking the image to open a zoomable lightbox overlay. */
  zoomable?: boolean;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

export interface ZoomLightboxProps {
  title?: string;
  src?: string;
  alt?: string;
  svgHtml?: string;
  onClose: () => void;
}

/**
 * Full-screen zoomable lightbox for both raster images and inline SVG diagrams.
 */
export function ZoomLightbox({
  title,
  src,
  alt,
  svgHtml,
  onClose,
}: ZoomLightboxProps) {
  const t = useT();
  const [zoom, setZoom] = useState(1);
  const [baseSize, setBaseSize] = useState<{ w: number; h: number } | null>(null);
  const mediaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      } else if (event.key === '+' || event.key === '=') {
        setZoom((z) => clampZoom(z + ZOOM_STEP));
      } else if (event.key === '-') {
        setZoom((z) => clampZoom(z - ZOOM_STEP));
      } else if (event.key === '0') {
        setZoom(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const measureBaseSize = () => {
    const el = mediaRef.current;
    if (!el || baseSize) return;
    if (el.clientWidth > 0 && el.clientHeight > 0) {
      setBaseSize({ w: el.clientWidth, h: el.clientHeight });
    }
  };

  const adjustZoom = (delta: number) => {
    measureBaseSize();
    setZoom((z) => clampZoom(z + delta));
  };

  const toggleQuickZoom = (event: React.MouseEvent) => {
    event.stopPropagation();
    if (zoom === 1) {
      adjustZoom(0.75);
    } else {
      setZoom(1);
    }
  };

  const scaledStyle: CSSProperties | undefined =
    zoom !== 1 && baseSize
      ? {
          width: `${Math.round(baseSize.w * zoom)}px`,
          height: `${Math.round(baseSize.h * zoom)}px`,
          maxWidth: 'none',
          maxHeight: 'none',
        }
      : undefined;

  const displayTitle = title || alt || 'preview';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle}
      onClick={onClose}
      onWheel={(event) => {
        if (Math.abs(event.deltaY) < 2) return;
        event.preventDefault();
        adjustZoom(event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP);
      }}
      className="fixed inset-0 z-50 flex flex-col bg-black/85 backdrop-blur-sm"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/40 px-4 py-2.5 text-white"
      >
        <span className="min-w-0 truncate text-body-small text-white/85">
          {displayTitle}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={t('md.zoomOut')}
            onClick={() => adjustZoom(-ZOOM_STEP)}
            disabled={zoom <= MIN_ZOOM}
            className="rounded-lg p-1.5 text-white/85 transition hover:bg-white/15 disabled:opacity-40"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={t('md.resetZoom')}
            onClick={() => setZoom(1)}
            className="inline-flex min-w-[3.5rem] items-center justify-center gap-1 rounded-lg px-2 py-1 font-mono text-label-small text-white/90 transition hover:bg-white/15"
          >
            {Math.round(zoom * 100)}%
            {zoom !== 1 && <RotateCcw className="h-3 w-3" />}
          </button>
          <button
            type="button"
            aria-label={t('md.zoomIn')}
            onClick={() => adjustZoom(ZOOM_STEP)}
            disabled={zoom >= MAX_ZOOM}
            className="rounded-lg p-1.5 text-white/85 transition hover:bg-white/15 disabled:opacity-40"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={t('common.closePreview')}
            onClick={onClose}
            className="ml-1 rounded-lg p-1.5 text-white/85 transition hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 overflow-auto p-4 sm:p-6">
        {svgHtml ? (
          <div
            ref={(el) => {
              mediaRef.current = el;
              if (el && !baseSize && el.clientWidth > 0 && el.clientHeight > 0) {
                setBaseSize({ w: el.clientWidth, h: el.clientHeight });
              }
            }}
            style={scaledStyle}
            onClick={toggleQuickZoom}
            dangerouslySetInnerHTML={{ __html: svgHtml }}
            className={`m-auto rounded-xl border border-code-line bg-code-bg p-4 shadow-2xl transition-[width,height] duration-150 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:w-full [&_svg]:max-w-none ${
              zoom === 1
                ? 'w-[min(92vw,920px)] cursor-zoom-in [&_svg]:max-h-[78vh]'
                : 'cursor-zoom-out'
            }`}
          />
        ) : src ? (
          <div
            ref={mediaRef}
            style={scaledStyle}
            onClick={toggleQuickZoom}
            className={`m-auto transition-[width,height] duration-150 ${
              zoom === 1
                ? 'max-h-[82vh] max-w-[92vw] cursor-zoom-in'
                : 'cursor-zoom-out'
            }`}
          >
            <img
              src={src}
              alt={alt || ''}
              onLoad={measureBaseSize}
              className="h-full w-full rounded-lg object-contain shadow-2xl"
            />
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/**
 * An image that always carries a size.
 *
 * The guidance asks for `width` and `height` on every image so the browser
 * can reserve the box before the bytes arrive — that is what keeps the
 * layout from jumping. When the size is not known (a data URL of an unknown
 * picture) it is published as soon as the image decodes.
 */
export function SafeImage({
  src,
  alt,
  className,
  tip,
  style,
  width,
  height,
  lazy,
  zoomable,
}: SafeImageProps) {
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  return (
    <>
      <img
        src={src}
        alt={alt}
        data-tip={tip}
        style={style}
        width={width ?? natural?.w}
        height={height ?? natural?.h}
        loading={lazy ? 'lazy' : undefined}
        decoding="async"
        onLoad={(event) => {
          const img = event.currentTarget;
          if (!width && !natural) setNatural({ w: img.naturalWidth, h: img.naturalHeight });
        }}
        onClick={
          zoomable
            ? (event) => {
                event.preventDefault();
                event.stopPropagation();
                setLightboxOpen(true);
              }
            : undefined
        }
        className={
          zoomable
            ? `${className ? `${className} ` : ''}cursor-zoom-in`
            : className
        }
      />
      {zoomable && lightboxOpen && (
        <ZoomLightbox
          title={alt}
          src={src}
          alt={alt}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
}
