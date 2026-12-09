import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import { useT } from '../../i18n';
import { ApiError } from '../../services/api';
import { M3AlertDialog } from '../common/M3AlertDialog';
import { TextEditor } from './TextEditor';
import { isDirty } from './editorUtils';

export interface FileViewerProps {
  relativePath: string;
  size: number;
  /** Content fingerprint from the read call; sent back on save to detect outside edits. */
  hash?: string;
  editable: boolean;
  content: string;
  /** Omitted for a binary file, which has no text to render. */
  renderPreview?: (content: string) => ReactNode;
  /**
   * Set for a file whose bytes are not text. The preview is rendered from
   * this URL instead of `content`, and the file is not editable.
   */
  binaryUrl?: string;
  renderBinaryPreview?: (url: string) => ReactNode;
  /** Omitted for a binary file, which cannot be edited. */
  onSave?: (content: string, baseHash: string) => Promise<void>;
  onBack: () => void;
  onReload: () => Promise<void>;
  backLabel?: string;
  extraActions?: ReactNode;
}

/**
 * Shared preview / edit shell for both the directory-tree file preview and the
 * artifact preview, so editing behaves identically in the two panels.
 */
export function FileViewer({
  relativePath,
  size,
  hash,
  editable,
  content,
  renderPreview,
  binaryUrl,
  renderBinaryPreview,
  onSave,
  onBack,
  onReload,
  backLabel,
  extraActions,
}: FileViewerProps) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [pendingBack, setPendingBack] = useState(false);
  const shownPathRef = useRef(relativePath);

  const dirty = isDirty(content, draft);

  // Switching to another file must not carry the previous draft over.
  useEffect(() => {
    if (shownPathRef.current === relativePath) return;
    shownPathRef.current = relativePath;
    setEditing(false);
    setDraft(content);
    setConflict(false);
    setSaveError(null);
  }, [relativePath, content]);

  useEffect(() => {
    if (!savedFlash) return;
    const timer = window.setTimeout(() => setSavedFlash(false), 2000);
    return () => window.clearTimeout(timer);
  }, [savedFlash]);

  const startEditing = () => {
    setDraft(content);
    setConflict(false);
    setSaveError(null);
    setEditing(true);
  };

  const leaveEditing = () => {
    setEditing(false);
    setDraft(content);
    setConflict(false);
    setSaveError(null);
  };

  const requestLeave = (goBack: boolean) => {
    if (editing && dirty) {
      setPendingBack(goBack);
      setDiscardOpen(true);
      return;
    }
    if (goBack) onBack();
    else leaveEditing();
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setConflict(false);
    setSaveError(null);
    if (!onSave) return;
    try {
      await onSave(draft, hash ?? '');
      setEditing(false);
      setSavedFlash(true);
    } catch (err) {
      if (err instanceof ApiError && err.statusCode === 409) {
        setConflict(true);
      } else {
        setSaveError(err instanceof Error ? err.message : t('editor.saveFailed'));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleReload = async () => {
    await onReload();
    leaveEditing();
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => requestLeave(true)}
          className="m3-touch-y m3-state-tonal inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-surface-container px-3.5 text-label-medium font-medium text-on-surface-variant transition-colors hover:text-on-surface"
        >
          <ArrowLeft className="h-4 w-4" />
          {backLabel ?? t('inspector.backToList')}
        </button>
        <div className="flex items-center gap-1.5">
          {extraActions}
          {editing ? (
            <>
              <button
                type="button"
                onClick={() => requestLeave(false)}
                disabled={saving}
                className="m3-touch m3-state-tonal inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-label-medium font-medium text-on-surface-variant disabled:opacity-40"
              >
                <X className="h-4 w-4" />
                {t('editor.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || !dirty}
                className="m3-touch m3-state-primary inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-label-medium font-medium text-on-primary disabled:opacity-40"
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                {t('editor.save')}
              </button>
            </>
          ) : (
            editable &&
            !binaryUrl && (
              <button
                type="button"
                onClick={startEditing}
                className="m3-touch m3-state-tonal inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-label-medium font-medium text-on-surface-variant hover:text-on-surface"
              >
                <Pencil className="h-4 w-4" />
                {t('editor.edit')}
              </button>
            )
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-body-small font-medium text-primary">
          {relativePath}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {savedFlash && (
            <span className="inline-flex items-center gap-1 text-label-small text-success">
              <Check className="h-3.5 w-3.5" />
              {t('editor.saved')}
            </span>
          )}
          {editing && dirty && (
            <span className="text-label-small text-warning">{t('editor.unsaved')}</span>
          )}
          <span className="text-label-small text-on-surface-variant">
            {size < 1024 ? `${size} B` : `${Math.round(size / 1024)} KB`}
          </span>
        </span>
      </div>

      {conflict && (
        <div className="rounded-2xl bg-error-container p-3.5 text-body-small text-on-error-container">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <p>{t('editor.conflict')}</p>
              <button
                type="button"
                onClick={() => void handleReload()}
                className="m3-touch m3-state-surface mt-2 inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-label-medium font-medium"
              >
                <RefreshCw className="h-4 w-4" />
                {t('editor.reload')}
              </button>
            </div>
          </div>
        </div>
      )}

      {saveError && (
        <div className="rounded-2xl bg-error-container p-3.5 text-body-small text-on-error-container">
          {saveError}
        </div>
      )}

      {editing ? (
        <TextEditor
          value={draft}
          onChange={setDraft}
          onSave={() => void handleSave()}
          onCancel={() => requestLeave(false)}
          label={t('editor.content')}
        />
      ) : binaryUrl && renderBinaryPreview ? (
        renderBinaryPreview(binaryUrl)
      ) : (
        renderPreview?.(content) ?? null
      )}

      <M3AlertDialog
        open={discardOpen}
        title={t('editor.discardTitle')}
        description={t('editor.discardBody')}
        confirmLabel={t('editor.discardConfirm')}
        cancelLabel={t('editor.discardCancel')}
        destructive
        onConfirm={() => {
          setDiscardOpen(false);
          const goBack = pendingBack;
          setPendingBack(false);
          leaveEditing();
          if (goBack) onBack();
        }}
        onCancel={() => {
          setDiscardOpen(false);
          setPendingBack(false);
        }}
      />
    </div>
  );
}
