import { useCallback, useEffect, useState } from 'react';
import type { SkillEntry } from '@agy-acp/shared';
import { RefreshCw, Sparkles } from 'lucide-react';
import { useT } from '../../i18n';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';

/**
 * The skills the agent loads for this workspace.
 *
 * Turning one off parks its directory (`<name>.disabled`) so the agent stops
 * loading it — that is the only lever the protocol gives us, so this panel is
 * a switch board rather than a picker.
 */
export function SkillsPanel() {
  const t = useT();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const workspaceId = activeSessionId
    ? snapshots[activeSessionId]?.workspaceId ?? undefined
    : undefined;

  const [skills, setSkills] = useState<SkillEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadSkills = useCallback(async () => {
    setError(null);
    try {
      const res = await api.listSkills(workspaceId);
      setSkills(res.skills);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('skills.failed'));
      setSkills([]);
    }
  }, [workspaceId, t]);

  useEffect(() => {
    void loadSkills();
  }, [loadSkills]);

  const toggleSkill = async (skill: SkillEntry) => {
    setBusy(skill.id);
    setError(null);
    try {
      await api.toggleSkill(skill.path, !skill.enabled, workspaceId);
      await loadSkills();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('skills.failed'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1.5 text-ink">
          <Sparkles className="h-3.5 w-3.5 text-accent" />
          <span className="text-xs font-medium">{t('skills.title')}</span>
        </div>
        <button
          type="button"
          onClick={() => void loadSkills()}
          className="inline-flex min-h-[26px] items-center gap-1 rounded-md px-1.5 text-[0.6875rem] text-ink-3 transition-colors hover:bg-veil hover:text-ink"
          aria-label={t('common.refresh')}
          data-tip={t('common.refresh')}
        >
          <RefreshCw className="h-3 w-3" />
          {t('common.refresh')}
        </button>
      </div>

      <div className="px-1 text-[0.6875rem] leading-relaxed text-ink-3">{t('skills.hint')}</div>

      {error && <div className="px-1 text-[0.6875rem] text-danger">{error}</div>}

      {skills === null ? (
        <div className="flex items-center gap-2 py-2 text-[0.6875rem] text-ink-3">
          <RefreshCw className="h-3 w-3 animate-spin" />
          {t('skills.loading')}
        </div>
      ) : skills.length === 0 ? (
        <div className="py-2 text-[0.6875rem] text-ink-3">{t('skills.empty')}</div>
      ) : (
        <div className="space-y-1">
          {skills.map((skill) => {
            const isBusy = busy === skill.id;
            return (
              <div
                key={skill.id}
                className="flex items-start justify-between gap-2 rounded-lg px-1.5 py-1.5 hover:bg-veil/60"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[0.75rem] font-medium text-ink">
                      {skill.name}
                    </span>
                    <span className="shrink-0 rounded-full bg-fill px-1.5 py-px text-[0.5625rem] font-medium text-ink-3">
                      {skill.scope === 'workspace'
                        ? t('skills.scopeWorkspace')
                        : t('skills.scopeGlobal')}
                    </span>
                  </div>
                  {skill.description && (
                    <div className="mt-0.5 line-clamp-2 text-[0.625rem] leading-relaxed text-ink-3">
                      {skill.description}
                    </div>
                  )}
                  <div className="mt-0.5 truncate font-mono text-[0.5625rem] text-ink-3/70">
                    {skill.source}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={skill.enabled}
                  aria-label={skill.name}
                  disabled={isBusy}
                  onClick={() => void toggleSkill(skill)}
                  className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                    skill.enabled ? 'bg-accent' : 'bg-track'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${
                      skill.enabled ? 'left-[18px]' : 'left-0.5'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
