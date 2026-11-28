import { Check } from 'lucide-react';

const SWITCH_SIZES = {
  sm: {
    track: 'h-[22px] w-[40px]',
    thumbOn: 'h-4 w-4 translate-x-[20px]',
    thumbOff: 'h-3 w-3 translate-x-[3px]',
    icon: 'h-2.5 w-2.5 stroke-[2.75]',
  },
  md: {
    track: 'h-[24px] w-[44px]',
    thumbOn: 'h-[18px] w-[18px] translate-x-[22px]',
    thumbOff: 'h-3.5 w-3.5 translate-x-[3px]',
    icon: 'h-3 w-3 stroke-[2.75]',
  },
} as const;

/**
 * Compact Material Design 3 Switch.
 *
 * Uses proportional borderless tonal tracks (`40x22` for dense panels like
 * Skills and `44x24` for Settings) so switches integrate cleanly alongside row
 * typography without oversized outer borders or tap-target padding bloat.
 */
export function M3Switch({
  label,
  checked,
  disabled = false,
  size = 'md',
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  size?: 'sm' | 'md';
  onChange: (next: boolean) => void;
}) {
  const s = SWITCH_SIZES[size];
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-38 ${s.track} ${
        checked
          ? 'border-transparent bg-primary'
          : 'border-outline/70 bg-surface-container-highest'
      }`}
    >
      <span
        className={`flex items-center justify-center rounded-full transition-all duration-200 ${
          checked
            ? `${s.thumbOn} bg-on-primary text-primary`
            : `${s.thumbOff} bg-outline`
        }`}
      >
        {checked && <Check className={s.icon} />}
      </span>
    </button>
  );
}
