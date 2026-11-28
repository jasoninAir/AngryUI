/**
 * The app's loading mark.
 *
 * Same drawing as the boot splash in index.html: the logo breathes while a
 * thin accent arc turns around it, so the swap from the HTML splash to the
 * React tree is invisible.
 */
export function LogoLoader({ label, size = 56 }: { label?: string; size?: number }) {
  return (
    <div
      className="flex flex-col items-center justify-center gap-4"
      role="status"
      aria-live="polite"
    >
      <span className="logo-loader" style={{ width: size, height: size }}>
        <img
          src="/icon.png"
          alt=""
          width={size}
          height={size}
          className="logo-loader-mark"
        />
        <span className="logo-loader-arc" aria-hidden="true" />
      </span>
      {label && <span className="text-body-small tracking-wide text-on-surface-variant">{label}</span>}
    </div>
  );
}