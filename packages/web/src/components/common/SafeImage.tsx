import { useState, type CSSProperties } from 'react';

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
}: SafeImageProps) {
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);

  return (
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
      className={className}
    />
  );
}
