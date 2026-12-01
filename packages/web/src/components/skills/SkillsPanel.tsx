import { useCallback, useEffect, useState } from 'react';
import type { McpServersResponse, SkillEntry } from '@agy-acp/shared';
import { FileText, Plug, RefreshCw, Sparkles } from 'lucide-react';
import { useT } from '../../i18n';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { M3Switch } from '../common/M3Switch';

const PROJECT_PROMPT_FILES = ['AGENTS.md', 'GEMINI.md'] as const;

/**
 * The configuration the agent loads for this workspace: project prompts, skills, and MCP servers.
 */
export function SkillsPanel() {
  const t = useT();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const navigateToLocalFile = useAppStore((s) => s.navigateToLocalFile);
  const workspaceId = activeSessionId
    ? snapshots[activeSessionId]?.workspaceId ?? undefined
    : undefined;

  const [skills, setSkills] = useState<SkillEntry[] | null>(null);
  const [mcp, setMcp] = useState<McpServersResponse | null>(null);
  const [presentPrompts, setPresentPrompts] = useState<Set<string>>(new Set());
  const [promptBusy, setPromptBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadPrompts = useCallback(async () => {
    if (!activeSessionId) {
      setPresentPrompts(new Set());
      return;
    }
    try {
      const tree = await api.fetchSessionTree(activeSessionId, 0, '');
      const names = new Set(
        tree.entries.filter((e) => e.kind === 'file').map((e) => e.name),
      );
      setPresentPrompts(names);
    } catch {
      setPresentPrompts(new Set());
    }
  }, [activeSessionId]);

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

  const loadMcp = useCallback(async () => {
    try {
      setMcp(await api.listMcpServers());
    } catch {
      setMcp({ servers: [], configPath: '', error: t('skills.mcpFailed') });
    }
  }, [t]);

  useEffect(() => {
    void loadSkills();
  }, [loadSkills]);

  useEffect(() => {
    void loadMcp();
  }, [loadMcp]);

  useEffect(() => {
    void loadPrompts();
  }, [loadPrompts]);

  const openOrCreatePrompt = async (fileName: string) => {
    if (!activeSessionId) return;
    if (presentPrompts.has(fileName)) {
      navigateToLocalFile({ path: fileName });
      return;
    }
    setPromptBusy(fileName);
    setError(null);
    try {
      await api.saveSessionFile(
        activeSessionId,
        0,
        fileName,
        `# ${fileName.replace(/\.md$/i, '')}\n\n`,
        undefined,
        true,
      );
      await loadPrompts();
      navigateToLocalFile({ path: fileName });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('skills.failed'));
    } finally {
      setPromptBusy(null);
    }
  };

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
      {activeSessionId && (
        <div className="space-y-2 pb-2">
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2 text-title-small font-medium text-on-surface">
              <FileText className="h-4 w-4 text-primary" />
              <span>{t('skills.promptsTitle')}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                void loadPrompts();
                void loadSkills();
                void loadMcp();
              }}
              className="m3-touch m3-state-surface flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant"
              aria-label={t('common.refresh')}
              data-tip={t('common.refresh')}
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
          <div className="px-1 text-body-small leading-relaxed text-on-surface-variant">
            {t('skills.promptsHint')}
          </div>
          <div className="space-y-1">
            {PROJECT_PROMPT_FILES.map((name) => {
              const exists = presentPrompts.has(name);
              const isPromptBusy = promptBusy === name;
              return (
                <div
                  key={name}
                  className="flex items-center justify-between gap-3 rounded-2xl px-2.5 py-2 transition-colors hover:bg-surface-container"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-mono text-body-medium font-medium text-on-surface">
                      {name}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-label-small font-medium ${
                        exists
                          ? 'bg-secondary-container text-on-secondary-container'
                          : 'bg-surface-container-high text-on-surface-variant'
                      }`}
                    >
                      {exists ? t('skills.promptExists') : t('skills.promptMissing')}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isPromptBusy}
                    onClick={() => void openOrCreatePrompt(name)}
                    className="m3-touch-y m3-state-surface shrink-0 rounded-full bg-surface-container-high px-3 py-1 text-label-medium font-medium text-primary disabled:opacity-50"
                  >
                    {exists ? t('skills.promptOpen') : t('skills.promptCreate')}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 text-title-small font-medium text-on-surface">
          <Sparkles className="h-4 w-4 text-primary" />
          <span>{t('skills.title')}</span>
        </div>
        {!activeSessionId && (
          <button
            type="button"
            onClick={() => {
              void loadSkills();
              void loadMcp();
            }}
            className="m3-touch m3-state-surface flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant"
            aria-label={t('common.refresh')}
            data-tip={t('common.refresh')}
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        )}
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

      <div className="flex items-center gap-2 px-1 pt-3 text-title-small font-medium text-on-surface">
        <Plug className="h-4 w-4 text-primary" />
        <span>{t('skills.mcpTitle')}</span>
      </div>
      <div className="px-1 text-body-small leading-relaxed text-on-surface-variant">
        {t('skills.mcpHint')}
      </div>
      {mcp?.error && <div className="px-1 text-body-small text-error">{mcp.error}</div>}
      {mcp === null ? (
        <div className="flex items-center gap-2 py-2 text-body-small text-on-surface-variant">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
          {t('skills.mcpLoading')}
        </div>
      ) : mcp.servers.length === 0 && !mcp.error ? (
        <div className="py-2 text-body-small text-on-surface-variant">{t('skills.mcpEmpty')}</div>
      ) : (
        <div className="space-y-1">
          {mcp.servers.map((server) => (
            <div
              key={server.name}
              className="flex items-start justify-between gap-3 rounded-2xl px-2.5 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-body-medium font-medium text-on-surface">
                    {server.name}
                  </span>
                  <span className="shrink-0 rounded-full bg-surface-container-high px-2 py-0.5 text-label-small font-medium text-on-surface-variant">
                    {server.type}
                  </span>
                </div>
                <div className="mt-0.5 truncate font-mono text-label-small text-on-surface-variant">
                  {server.target}
                </div>
              </div>
            </div>
          ))}
          {mcp.configPath && (
            <div className="px-2.5 pt-1 font-mono text-label-small text-on-surface-variant opacity-70">
              {mcp.configPath}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
