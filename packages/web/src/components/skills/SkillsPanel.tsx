import { useCallback, useEffect, useState } from 'react';
import type { SkillEntry } from '@agy-acp/shared';
import { RefreshCw, Sparkles } from 'lucide-react';
import { useT } from '../../i18n';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { M3Switch } from '../common/M3Switch';

/**
 * The skills the agent loads for this workspace.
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
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 text-title-small font-medium text-on-surface">
          <Sparkles className="h-4 w-4 text-primary" />
          <span>{t('skills.title')}</span>
        </div>
        <button
          type="button"
          onClick={() => void loadSkills()}
          className="m3-touch m3-state-surface flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant"
          aria-label={t('common.refresh')}
          data-tip={t('common.refresh')}
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      <div className="px-1 text-body-small leading-relaxed text-on-surface-variant">
        {t('skills.hint')}
      </div>

      {error && <div className="px-1 text-body-small text-error">{error}</div>}

      {skills === null ? (
        <div className="flex items-center gap-2 py-2 text-body-small text-on-surface-variant">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
          {t('skills.loading')}
        </div>
      ) : skills.length === 0 ? (
        <div className="py-2 text-body-small text-on-surface-variant">{t('skills.empty')}</div>
      ) : (
        <div className="space-y-1">
          {skills.map((skill) => {
            const isBusy = busy === skill.id;
            return (
              <div
                key={skill.id}
                className="flex items-start justify-between gap-3 rounded-2xl px-2.5 py-2.5 transition-colors hover:bg-surface-container"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-body-medium font-medium text-on-surface">
                      {skill.name}
                    </span>
                    <span className="shrink-0 rounded-full bg-surface-container-high px-2 py-0.5 text-label-small font-medium text-on-surface-variant">
                      {skill.scope === 'workspace'
                        ? t('skills.scopeWorkspace')
                        : t('skills.scopeGlobal')}
                    </span>
                  </div>
                  {skill.description && (
                    <div className="mt-0.5 line-clamp-2 text-body-small leading-relaxed text-on-surface-variant">
                      {skill.description}
                    </div>
                  )}
                  <div className="mt-0.5 truncate font-mono text-label-small text-on-surface-variant">
                    {skill.source}
                  </div>
                </div>
                <M3Switch
                  label={skill.name}
                  size="sm"
                  checked={skill.enabled}
                  disabled={isBusy}
                  onChange={() => void toggleSkill(skill)}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
