import { Volume2 } from 'lucide-react';
import { useT } from '../../i18n';
import { useAppStore } from '../../stores/appStore';
import { M3Switch } from '../common/M3Switch';

/** Sound alert preferences: a master switch, one switch per cue, and a volume. */
export function SoundSettingsSection() {
  const t = useT();
  const settings = useAppStore((s) => s.soundSettings);
  const setSoundSettings = useAppStore((s) => s.setSoundSettings);
  const volumePercent = Math.round(settings.volume * 100);

  return (
    <section className="py-4">
      <div className="mb-1 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-title-small font-medium text-on-surface">
          <Volume2 className="h-4 w-4 text-primary" />
          {t('settings.sounds')}
        </div>
        <M3Switch
          label={t('settings.sounds')}
          checked={settings.enabled}
          onChange={(enabled) => setSoundSettings({ enabled })}
        />
      </div>
      <div className="mb-3 text-body-small leading-relaxed text-on-surface-variant">
        {t('settings.soundsHint')}
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-body-medium text-on-surface">{t('settings.soundPermission')}</span>
          <M3Switch
            label={t('settings.soundPermission')}
            size="sm"
            checked={settings.permission}
            disabled={!settings.enabled}
            onChange={(permission) => setSoundSettings({ permission })}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-body-medium text-on-surface">{t('settings.soundCompletion')}</span>
          <M3Switch
            label={t('settings.soundCompletion')}
            size="sm"
            checked={settings.completion}
            disabled={!settings.enabled}
            onChange={(completion) => setSoundSettings({ completion })}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-body-medium text-on-surface">{t('settings.soundVolume')}</span>
          <div className="flex items-center gap-2.5">
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={volumePercent}
              disabled={!settings.enabled}
              aria-label={t('settings.soundVolume')}
              onChange={(event) => setSoundSettings({ volume: Number(event.target.value) / 100 })}
              className="h-1.5 w-32 accent-primary disabled:opacity-38"
            />
            <span className="w-10 text-right text-label-medium tabular-nums text-on-surface-variant">
              {volumePercent}%
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
