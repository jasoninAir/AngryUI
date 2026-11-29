interface BrandLogoProps {
  size?: number;
  className?: string;
  label?: string;
  tip?: string;
}

/**
 * Vector AngryUI mark rendered in `currentColor` so it adapts to light/dark
 * themes automatically. Kept in sync with `public/icon.svg` and `index.html`.
 */
export function BrandLogo({ size = 32, className = 'text-primary', label, tip }: BrandLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      fill="none"
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-tip={tip}
    >
      <path
        fill="currentColor"
        fillOpacity="0.78"
        d="M56.2 21.8C57.1 20.2 59.4 20.2 60.3 21.8L74.4 46.2C75.1 47.4 74.6 48.9 73.4 49.5L65.1 54.0C64.0 54.6 62.6 54.2 62.0 53.1L58.2 46.2L34.0 88.2C33.4 89.3 32.0 89.7 30.9 89.1L23.4 85.0C22.2 84.3 21.8 82.8 22.5 81.6L56.2 21.8Z"
      />
      <path
        fill="currentColor"
        fillOpacity="0.78"
        d="M84.4 76.2C83.7 75.0 84.1 73.5 85.2 72.8L91.8 68.5C93.0 67.7 94.6 68.1 95.3 69.3L110.2 95.8C111.1 97.4 109.9 99.4 108.1 99.4H97.8C96.9 99.4 96.1 98.9 95.7 98.1L84.4 76.2Z"
      />
      <path
        fill="currentColor"
        d="M18.6 104.2C17.4 103.0 17.8 101.0 19.3 100.3C41.5 90.4 64.8 72.2 84.8 46.2L77.0 41.2C75.7 40.4 76.1 38.4 77.6 38.0L108.2 29.8C109.8 29.4 111.3 30.8 110.9 32.4L103.2 63.1C102.8 64.6 100.8 65.0 99.9 63.7L94.4 55.6C73.2 82.2 48.2 98.6 21.8 105.2C20.6 105.5 19.4 105.1 18.6 104.2Z"
      />
    </svg>
  );
}
