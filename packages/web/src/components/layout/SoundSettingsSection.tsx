import { Volume2 } from 'lucide-react';
import { useT } from '../../i18n';
import { useAppStore } from '../../stores/appStore';

function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-40 ${
        checked ? 'bg-accent' : 'bg-veil-strong'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

/** Sound alert preferences: a master switch, one switch per cue, and a volume. */
export function SoundSettingsSection() {
  const t = useT();
  const settings = useAppStore((s) => s.soundSettings);
  const setSoundSettings = useAppStore((s) => s.setSoundSettings);

  return (
    <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-ink">
          <Volume2 className="h-3.5 w-3.5 text-accent" />
          {t('settings.sounds')}
        </div>
        <Switch
          label={t('settings.sounds')}
          checked={settings.enabled}
          disabled={false}
          onChange={(enabled) => setSoundSettings({ enabled })}
        />
      </div>
      <div className="mb-2 text-[0.6875rem] leading-relaxed text-ink-3">
        {t('settings.soundsHint')}
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t('settings.soundPermission')}</span>
          <Switch
            label={t('settings.soundPermission')}
            checked={settings.permission}
            disabled={!settings.enabled}
            onChange={(permission) => setSoundSettings({ permission })}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t('settings.soundCompletion')}</span>
          <Switch
            label={t('settings.soundCompletion')}
            checked={settings.completion}
            disabled={!settings.enabled}
            onChange={(completion) => setSoundSettings({ completion })}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t('settings.soundVolume')}</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(settings.volume * 100)}
            disabled={!settings.enabled}
            aria-label={t('settings.soundVolume')}
            onChange={(event) => setSoundSettings({ volume: Number(event.target.value) / 100 })}
            className="h-1 w-32 accent-accent disabled:opacity-40"
          />
        </div>
      </div>
    </div>
  );
}
