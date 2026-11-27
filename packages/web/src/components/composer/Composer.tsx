import { useEffect, useMemo, useRef, useState } from 'react';
import type { ConfigOption, FileMatch, PromptMode } from '@agy-acp/shared';
import {
  ArrowRight,
  Bot,
  Brain,
  Check,
  ChevronUp,
  Clock,
  FileText,
  ImagePlus,
  Loader2,
  Square,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { useT } from '../../i18n';
import { SafeImage } from '../common/SafeImage';
import { QuotaButton } from './QuotaButton';
import { SkipPermissionsToggle } from './SkipPermissionsToggle';
import {
  type DetectedTrigger,
  composerControls,
  detectTrigger,
  filterCommands,
  isImeComposingEvent,
  replaceTriggerToken,
  resolveEnterSendMode,
} from './composerUtils';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES_PER_PROMPT = 5;
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

interface AttachedImage {
  id: string;
  mimeType: string;
  data: string;
  name: string;
  previewUrl: string;
}

interface AttachedFile {
  path: string;
  name: string;
  relativePath: string;
}

type Translate = ReturnType<typeof useT>;

/** Icons shown for the session config options on narrow (mobile) screens. */
const CONFIG_ICONS: Record<string, LucideIcon> = {
  model: Bot,
  thought_level: Brain,
  mode: Zap,
};

async function blobToBase64(blob: Blob, t: Translate): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error(t('composer.imageReadFailed')));
    reader.readAsDataURL(blob);
  });
}

async function compressImageIfNeeded(
  file: File,
  t: Translate,
): Promise<{ mimeType: string; data: string }> {
  if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
    throw new Error(t('composer.imageUnsupported'));
  }

  if (file.size <= MAX_IMAGE_BYTES) {
    return {
      mimeType: file.type,
      data: await blobToBase64(file, t),
    };
  }

  // Client-side canvas downscale/recompress when > 5 MB
  const bitmap = await createImageBitmap(file);
  try {
    const maxDim = 2048;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('composer.imageContextFailed'));
    ctx.drawImage(bitmap, 0, 0, width, height);

    const targetMime = file.type === 'image/png' ? 'image/jpeg' : file.type;
    for (const quality of [0.85, 0.7, 0.5]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, targetMime, quality),
      );
      if (blob && blob.size <= MAX_IMAGE_BYTES) {
        return {
          mimeType: targetMime,
          data: await blobToBase64(blob, t),
        };
      }
    }
    throw new Error(t('composer.imageTooLarge'));
  } finally {
    bitmap.close();
  }
}

function formatTokenCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

interface AnchorRect {
  top: number;
  left: number;
}

/** Places a popover above the control that opened it. */
function placePopover(el: HTMLElement, anchorRect: AnchorRect | undefined) {
  if (!anchorRect) return;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
  const isNarrow = vw < 480;
  const popoverWidth = isNarrow ? vw - 24 : Math.min(340, vw - 24);
  const left = isNarrow
    ? 12
    : Math.max(12, Math.min(anchorRect.left, vw - popoverWidth - 12));
  const bottom = Math.max(12, vh - anchorRect.top + 8);
  const maxHeight = Math.max(160, Math.min(400, anchorRect.top - 24));
  el.style.left = `${left}px`;
  el.style.bottom = `${bottom}px`;
  el.style.width = `${popoverWidth}px`;
  el.style.maxHeight = `${maxHeight}px`;
}

function ConfigPickerPopover({
  option,
  anchorRect,
  onSelect,
  onClose,
}: {
  option: ConfigOption | undefined;
  anchorRect: AnchorRect | undefined;
  onSelect: (value: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  // The anchor is captured when the trigger is clicked; the popover is
  // opened by the browser (popovertarget), so it has to read the position
  // from here when it reports "open".
  const anchorRef = useRef<AnchorRect | undefined>(anchorRect);
  anchorRef.current = anchorRect;
  const grouped = useMemo(() => {
    const groups = new Map<string, NonNullable<typeof option>['options']>();
    for (const item of option?.options ?? []) {
      const key = item.group || '';
      const arr = groups.get(key) ?? [];
      arr.push(item);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [option?.options]);

  // A native popover: Esc and click-outside are the browser's job, and the
  // panel sits in the top layer so nothing clips it.
  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const onToggle = (event: Event) => {
      const toggle = event as ToggleEvent;
      if (toggle.newState === 'open') {
        placePopover(el, anchorRef.current);
      } else {
        onClose();
      }
    };
    el.addEventListener('toggle', onToggle);
    return () => el.removeEventListener('toggle', onToggle);
  }, [onClose]);

  // The panel only exists while an option is being edited, so it cannot rely
  // on the trigger's `popoverTarget` alone: it opens itself once it is in the
  // DOM. That is also what makes a hotkey able to open it.
  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    if (!el.matches(':popover-open')) el.showPopover();
  }, [option, anchorRect]);

  // The anchor can move (another option was requested while open).
  useEffect(() => {
    const el = popoverRef.current;
    if (!el || !el.matches(':popover-open')) return;
    placePopover(el, anchorRef.current);
  }, [anchorRect]);

  if (!option || !anchorRect) return null;

  return (
    <div
      id="config-picker"
      ref={popoverRef}
      popover="auto"
      className="popover-anchored glass glass-edge z-50 flex flex-col overflow-hidden rounded-2xl border border-line-strong/90 shadow-2xl shadow-black/50"
    >
        <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
          <div className="min-w-0 pr-2">
            <h3 className="truncate text-xs font-semibold text-ink">{option.name}</h3>
            {option.description && (
              <p className="truncate text-[0.6875rem] text-ink-2">{option.description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => popoverRef.current?.hidePopover()}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-fill hover:text-ink"
            aria-label={t('common.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2.5 overflow-y-auto p-2.5">
          {grouped.map(([groupName, items]) => (
            <div key={groupName || '__default'} className="space-y-1">
              {groupName && (
                <div className="px-2 py-0.5 text-[0.625rem] font-semibold tracking-wider text-ink-2 uppercase">
                  {groupName}
                </div>
              )}
              {items.map((item) => {
                const selected = item.value === option.currentValue;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => {
                      onSelect(item.value);
                      onClose();
                    }}
                    className={`flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 py-2 text-left transition-colors ${
                      selected
                        ? 'border border-accent/40 bg-accent/15 text-accent'
                        : 'border border-transparent bg-fill/40 text-ink hover:bg-fill'
                    }`}
                  >
                    <div className="min-w-0 pr-3">
                      <div className="truncate text-xs font-medium">{item.name}</div>
                      {item.description && (
                        <div className="line-clamp-2 text-[0.6875rem] text-ink-2">
                          {item.description}
                        </div>
                      )}
                    </div>
                    {selected && <Check className="h-4 w-4 shrink-0 text-accent" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
  );
}

export function Composer() {
  const t = useT();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const sendPrompt = useAppStore((s) => s.sendPrompt);
  const cancelActiveTurn = useAppStore((s) => s.cancelActiveTurn);
  const removeQueuedPrompt = useAppStore((s) => s.removeQueuedPrompt);
  const clearQueuedPrompts = useAppStore((s) => s.clearQueuedPrompts);
  const setConfigOption = useAppStore((s) => s.setConfigOption);
  const configPickerRequest = useAppStore((s) => s.configPickerRequest);
  const clearConfigPickerRequest = useAppStore((s) => s.clearConfigPickerRequest);

  const snapshot = activeSessionId ? snapshots[activeSessionId] : undefined;
  const currentModelId =
    snapshot?.configOptions.find((opt) => opt.id === 'model')?.currentValue ?? undefined;

  const [editing, setEditing] = useState<{
    option: ConfigOption;
    rect: AnchorRect;
  } | null>(null);
  const [text, setText] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [isComposing, setIsComposing] = useState(false);
  const composingRef = useRef(false);

  const [files, setFiles] = useState<AttachedFile[]>([]);
  const [images, setImages] = useState<AttachedImage[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  const [trigger, setTrigger] = useState<DetectedTrigger | null>(null);
  const [fileResults, setFileResults] = useState<FileMatch[]>([]);
  const [fileLoading, setFileLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** The row the autocomplete is anchored to. */
  const composerAnchorRef = useRef<HTMLDivElement | null>(null);
  const autocompleteRef = useRef<HTMLDivElement | null>(null);
  const lastCompositionEndAtRef = useRef(0);
  /** The config buttons, so a hotkey can open the picker at the right anchor. */
  const configTriggerRefs = useRef(new Map<string, HTMLButtonElement>());

  // Reset draft attachments when switching sessions cleanly
  useEffect(() => {
    setText('');
    setCursorPos(0);
    setFiles([]);
    setImages([]);
    setTrigger(null);
    setFileResults([]);
    setLocalError(null);
    setEditing(null);
  }, [activeSessionId]);

  // A hotkey asks for a picker to open. The panel is anchored to the same
  // button the pointer would have clicked, so both paths look identical.
  useEffect(() => {
    const request = configPickerRequest;
    if (!request) return;
    const option = snapshot?.configOptions.find((opt) => opt.id === request.optionId);
    const anchor = option ? configTriggerRefs.current.get(request.optionId) : undefined;
    clearConfigPickerRequest();
    if (!option || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    setEditing({ option, rect: { top: rect.top, left: rect.left } });
  }, [configPickerRequest, snapshot, clearConfigPickerRequest]);

  // Auto-resize textarea height
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(208, el.scrollHeight)}px`;
  }, [text]);

  // Evaluate trigger whenever text/cursor changes OUTSIDE IME composition
  useEffect(() => {
    if (isComposing) return;
    const detected = detectTrigger(text, cursorPos);
    setTrigger(detected);
    setActiveIndex(0);
  }, [text, cursorPos, isComposing]);

  // 150ms debounced @ file search
  useEffect(() => {
    if (!snapshot || trigger?.trigger !== '@') {
      setFileResults([]);
      setFileLoading(false);
      return;
    }

    let cancelled = false;
    setFileLoading(true);
    const timer = window.setTimeout(() => {
      api
        .searchSessionFiles(snapshot.sessionId, trigger.query)
        .then((res) => {
          if (!cancelled) {
            setFileResults(res.files);
          }
        })
        .catch(() => {
          if (!cancelled) setFileResults([]);
        })
        .finally(() => {
          if (!cancelled) setFileLoading(false);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [snapshot?.sessionId, trigger]);

  const commandResults = useMemo(() => {
    if (!snapshot || trigger?.trigger !== '/') return [];
    return filterCommands(snapshot.availableCommands, trigger.query).slice(0, 30);
  }, [snapshot, trigger]);

  // Declared before the early return below so the hook order stays stable
  // whether or not a session is loaded.
  const showPopover =
    !!snapshot &&
    !isComposing &&
    trigger !== null &&
    ((trigger.trigger === '/' && snapshot.availableCommands.length > 0) ||
      trigger.trigger === '@');

  // The autocomplete is a native popover: the browser dismisses it on Esc
  // and on a click outside, and keeps it in the top layer. It still has to
  // be placed by hand, because a popover is positioned against the viewport.
  useEffect(() => {
    const el = autocompleteRef.current;
    const anchor = composerAnchorRef.current;
    if (!el || !anchor) return;
    if (!showPopover) {
      if (el.matches(':popover-open')) el.hidePopover();
      return;
    }
    const rect = anchor.getBoundingClientRect();
    el.style.left = `${rect.left + 10}px`;
    el.style.width = `${Math.max(180, rect.width - 20)}px`;
    el.style.bottom = `${window.innerHeight - rect.top + 6}px`;
    el.style.maxHeight = `${Math.max(160, Math.min(240, rect.top - 100))}px`;
    if (!el.matches(':popover-open')) el.showPopover();
  }, [showPopover]);

  if (!snapshot) return null;

  const isAwaitingPermission = snapshot.status === 'awaiting_permission';
  const hasDraft = text.trim().length > 0 || files.length > 0 || images.length > 0;
  // The queue and interrupt controls are reachable while the session is
  // running, while an approval is pending and after a prompt error: only the
  // plain send is reserved for the idle session.
  const controls = composerControls(snapshot.status);
  const canSend = controls.showSend && hasDraft;
  const canSendWhileBusy = hasDraft;

  const handleSelectCommand = (name: string) => {
    if (!trigger) return;
    const { nextText, nextCursorPos } = replaceTriggerToken(
      text,
      trigger.startIndex,
      cursorPos,
      `/${name} `,
    );
    setText(nextText);
    setCursorPos(nextCursorPos);
    setTrigger(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextCursorPos, nextCursorPos);
    });
  };

  const handleSelectFile = (match: FileMatch) => {
    let nextPos = cursorPos;
    if (trigger) {
      const { nextText, nextCursorPos } = replaceTriggerToken(
        text,
        trigger.startIndex,
        cursorPos,
        '',
      );
      setText(nextText);
      setCursorPos(nextCursorPos);
      nextPos = nextCursorPos;
    }
    setFiles((prev) =>
      prev.some((f) => f.path === match.path)
        ? prev
        : [...prev, { path: match.path, name: match.name, relativePath: match.relativePath }],
    );
    setTrigger(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleFilesAdded = async (fileList: FileList | File[]) => {
    setLocalError(null);
    const items = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (items.length === 0) return;

    const remainingSlots = Math.max(0, MAX_IMAGES_PER_PROMPT - images.length);
    if (remainingSlots === 0) {
      setLocalError(t('composer.maxImages', { count: MAX_IMAGES_PER_PROMPT }));
      return;
    }

    for (const item of items.slice(0, remainingSlots)) {
      try {
        const compressed = await compressImageIfNeeded(item, t);
        const previewUrl = `data:${compressed.mimeType};base64,${compressed.data}`;
        setImages((prev) =>
          prev.length >= MAX_IMAGES_PER_PROMPT
            ? prev
            : [
                ...prev,
                {
                  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  mimeType: compressed.mimeType,
                  data: compressed.data,
                  name: item.name || 'image',
                  previewUrl,
                },
              ],
        );
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : t('composer.imageFailed'));
      }
    }
    if (items.length > remainingSlots) {
      setLocalError(
        t('composer.maxImagesCut', { count: MAX_IMAGES_PER_PROMPT, kept: remainingSlots }),
      );
    }
  };

  const handleSend = (mode: PromptMode = 'now') => {
    if (mode === 'now' ? !canSend : !canSendWhileBusy) return;
    setLocalError(null);
    const currentText = text;
    const currentFiles = files.map((f) => f.path);
    const currentImages = images.map((img) => ({
      mimeType: img.mimeType,
      data: img.data,
      name: img.name,
    }));

    setText('');
    setCursorPos(0);
    setFiles([]);
    setImages([]);
    setTrigger(null);

    void sendPrompt(currentText, currentFiles, currentImages, mode);
  };


  const activeListLength =
    trigger?.trigger === '/' ? commandResults.length : fileResults.length;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      isImeComposingEvent(composingRef.current, e.nativeEvent.isComposing, e.keyCode) ||
      (e.key === 'Enter' && performance.now() - lastCompositionEndAtRef.current < 80)
    ) {
      return;
    }

    if (showPopover && activeListLength > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % activeListLength);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + activeListLength) % activeListLength);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setTrigger(null);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (trigger?.trigger === '/') {
          const cmd = commandResults[activeIndex];
          if (cmd) handleSelectCommand(cmd.name);
        } else if (trigger?.trigger === '@') {
          const match = fileResults[activeIndex];
          if (match) handleSelectFile(match);
        }
        return;
      }
    }

    // Desktop convenience: Enter submits without Shift; mobile uses explicit Send button or Return cleanly
    if (e.key === 'Enter' && !e.shiftKey && (e.metaKey || e.ctrlKey || window.innerWidth >= 768)) {
      e.preventDefault();
      // Enter always does something with the draft: send it now when the
      // session allows it, queue it when the session is busy.
      const mode = resolveEnterSendMode(snapshot.status, hasDraft);
      if (mode) handleSend(mode);
    }
  };

  return (
    <div
      className="safe-bottom relative flex-none px-3 pt-2.5 pb-3 @min-[40rem]:px-5"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length > 0) {
          void handleFilesAdded(e.dataTransfer.files);
        }
      }}
    >
      {/* The panel floats: it never fills the column edge to edge. */}
      <div className="relative mx-auto w-full max-w-[56rem]" ref={composerAnchorRef}>
      {/* / or @ Autocomplete — a native popover, so Esc and click-outside are
          the browser's job and the panel is never clipped by its ancestors. */}
      {(
        <div
          ref={autocompleteRef}
          popover="auto"
          className="glass glass-edge popover-anchored z-30 overflow-y-auto rounded-2xl border border-line-strong/80 shadow-2xl"
        >
          {trigger?.trigger === '/' ? (
            commandResults.length === 0 ? (
              <div className="px-3 py-3 text-xs text-ink-2">{t('composer.noCommands')}</div>
            ) : (
              commandResults.map((cmd, idx) => (
                <button
                  key={cmd.name}
                  type="button"
                  onClick={() => handleSelectCommand(cmd.name)}
                  className={`flex min-h-[44px] w-full flex-col justify-center border-b border-line/60 px-3 py-2 text-left last:border-b-0 ${
                    idx === activeIndex ? 'bg-accent/20' : 'hover:bg-fill'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-accent">
                      /{cmd.name}
                    </span>
                    {cmd.inputHint && (
                      <span className="text-[0.6875rem] text-ink-3">{cmd.inputHint}</span>
                    )}
                  </div>
                  <div className="line-clamp-1 text-[0.6875rem] text-ink-2">{cmd.description}</div>
                </button>
              ))
            )
          ) : fileLoading ? (
            <div className="flex items-center gap-2 px-3 py-3 text-xs text-ink-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t('composer.searchingFiles')}
            </div>
          ) : fileResults.length === 0 ? (
            <div className="px-3 py-3 text-xs text-ink-2">{t('composer.noFiles')}</div>
          ) : (
            fileResults.map((f, idx) => (
              <button
                key={f.path}
                type="button"
                onClick={() => handleSelectFile(f)}
                className={`flex min-h-[44px] w-full items-center justify-between gap-2 border-b border-line/60 px-3 py-2 text-left last:border-b-0 ${
                  idx === activeIndex ? 'bg-accent/20' : 'hover:bg-fill'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-mono text-xs font-medium text-ink">
                    {f.name}
                  </div>
                  <div className="truncate font-mono text-[0.625rem] text-ink-2">
                    {f.relativePath}
                  </div>
                </div>
                {f.rootIndex > 0 && (
                  <span className="shrink-0 rounded bg-fill px-1.5 py-0.5 text-[0.625rem] text-ink-2">
                    {t('composer.extraDir')}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}

      {/* Queued prompts waiting for the current turn to end */}
      {snapshot.queuedPrompts.length > 0 && (
        <div className="mb-2 rounded-xl border border-line bg-veil/50 px-2 py-1.5">
          <div className="flex items-center justify-between px-1 pb-1">
            <span className="text-[0.6875rem] text-ink-3">{t('composer.queueTray')}</span>
            <button
              type="button"
              onClick={() => clearQueuedPrompts(snapshot.sessionId)}
              className="text-[0.6875rem] text-ink-3 transition-colors hover:text-ink"
            >
              {t('composer.queueClear')}
            </button>
          </div>
          {snapshot.queuedPrompts.map((q) => (
            <div key={q.messageId} className="flex items-start gap-2 px-1 py-0.5">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              <span className="min-w-0 flex-1 truncate text-xs text-ink-2" data-tip={q.text}>{q.text}</span>
              <button
                type="button"
                onClick={() => removeQueuedPrompt(snapshot.sessionId, q.messageId)}
                className="shrink-0 rounded p-0.5 text-ink-3 transition-colors hover:text-ink"
                aria-label={t('composer.queueRemove')}
                data-tip={t('composer.queueRemove')}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/*
        The composer is a floating capsule. The recessed grey shell carries
        the session status on top; the white input capsule sits nested inside
        it, leaving a thin rim on the sides and below. The shell grows
        upwards with the draft, so the action buttons stay pinned to the
        bottom right of the screen.
      */}
      <div className="rounded-[26px] bg-canvas pb-1.5 shadow-[0_10px_40px_rgba(0,0,0,0.10)]">
        {/* Session status: model / thought level / mode + context usage + quota */}
        <div className="px-3 pt-1.5 pb-0.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-0.5 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]">
              {snapshot.configOptions.map((opt) => {
                const currentLabel =
                  opt.options.find((o) => o.value === opt.currentValue)?.name ?? opt.currentValue;
                const shortLabel =
                  opt.id === 'model'
                    ? t('composer.configModel')
                    : opt.id === 'thought_level'
                      ? t('composer.configThought')
                      : opt.id === 'mode'
                        ? t('composer.configMode')
                        : opt.name;
                const Icon = CONFIG_ICONS[opt.id];
                return (
                  <button
                    key={opt.id}
                    type="button"
                    ref={(el) => {
                      if (el) configTriggerRefs.current.set(opt.id, el);
                      else configTriggerRefs.current.delete(opt.id);
                    }}
                    data-config-id={opt.id}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setEditing({ option: opt, rect: { top: rect.top, left: rect.left } });
                    }}
                    aria-label={`${shortLabel}: ${currentLabel}`}
                    data-tip={`${shortLabel}: ${currentLabel}`}
                    className={`inline-flex min-h-[26px] shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[0.75rem] transition-colors @min-[40rem]:gap-1.5 ${
                      editing?.option.id === opt.id
                        ? 'bg-veil-strong text-ink'
                        : 'text-ink-2 hover:bg-veil hover:text-ink'
                    }`}
                  >
                    {Icon && <Icon className="h-3.5 w-3.5 shrink-0 @min-[40rem]:hidden" />}
                    <span className="hidden text-ink-3 @min-[40rem]:inline">{shortLabel}</span>
                    <span className="hidden max-w-[120px] truncate font-medium text-ink @min-[40rem]:inline">
                      {currentLabel}
                    </span>
                    <ChevronUp className="h-3 w-3 shrink-0 text-ink-3" />
                  </button>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {snapshot.usage && (
                <div className="flex shrink-0 items-center gap-2 text-[0.6875rem] text-ink-3">
                  <div className="hidden h-1 w-10 overflow-hidden rounded-full bg-track @min-[40rem]:block">
                    <div
                      className={`h-full transition-all ${
                        snapshot.usage.size > 0 &&
                        snapshot.usage.used / snapshot.usage.size > 0.85
                          ? 'bg-danger'
                          : 'bg-accent'
                      }`}
                      style={{
                        width: `${
                          snapshot.usage.size > 0
                            ? Math.min(
                                100,
                                Math.round((snapshot.usage.used / snapshot.usage.size) * 100),
                              )
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                  <span className="tabular-nums">
                    {formatTokenCount(snapshot.usage.used)}/{formatTokenCount(snapshot.usage.size)}
                  </span>
                </div>
              )}
              <SkipPermissionsToggle sessionId={snapshot.sessionId} />
              <QuotaButton modelId={currentModelId} />
            </div>
          </div>
        </div>

        {/* Input capsule, nested in the shell. The shell carries the bottom
            inset as padding: a margin here would collapse through it and
            leave the two capsule edges flush. */}
        <div className="mx-1.5 rounded-[20px] bg-surface px-2 pb-1.5 pt-2">
          {(files.length > 0 || images.length > 0 || localError) && (
            <div className="mb-1.5 space-y-1.5 px-1">
              {localError && <div className="text-xs text-danger">{localError}</div>}
              {(files.length > 0 || images.length > 0) && (
                <div className="flex flex-wrap gap-1.5">
                  {files.map((f) => (
                    <span
                      key={f.path}
                      className="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/10 px-2 py-1 text-xs text-accent"
                    >
                      <FileText className="h-3.5 w-3.5 shrink-0" />
                      <span className="max-w-[140px] truncate font-mono">{f.name}</span>
                      <button
                        type="button"
                        onClick={() => setFiles((prev) => prev.filter((x) => x.path !== f.path))}
                        className="ml-0.5 rounded p-0.5 hover:bg-accent/20"
                        aria-label={t('composer.removeFile', { name: f.name })}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  {images.map((img) => (
                    <div
                      key={img.id}
                      className="relative overflow-hidden rounded-lg border border-line-strong bg-surface"
                    >
                      <SafeImage
                        src={img.previewUrl}
                        alt={img.name}
                        width={48}
                        height={48}
                        className="h-12 w-12 object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setImages((prev) => prev.filter((x) => x.id !== img.id))}
                        className="absolute top-0.5 right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white hover:bg-danger"
                        aria-label={t('composer.removeImage')}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Main Input Row */}
          <div className="flex items-end gap-1">
            <div className="flex shrink-0 items-center pb-1">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void handleFilesAdded(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-8 w-8 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-veil hover:text-ink disabled:opacity-40"
                aria-label={t('composer.uploadImage')}
                data-tip={t('composer.uploadImage')}
              >
                <ImagePlus className="h-4 w-4" />
              </button>
            </div>

            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              disabled={controls.inputDisabled}
              placeholder={
                isAwaitingPermission ? t('composer.placeholderPermission') : t('composer.placeholder')
              }
              onChange={(e) => {
                setText(e.target.value);
                setCursorPos(e.target.selectionStart ?? e.target.value.length);
              }}
              onSelect={(e) => {
                setCursorPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
              }}
              onCompositionStart={() => {
                composingRef.current = true;
                setIsComposing(true);
              }}
              onCompositionEnd={(e) => {
                composingRef.current = false;
                lastCompositionEndAtRef.current = performance.now();
                setIsComposing(false);
                setText(e.currentTarget.value);
                setCursorPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
              }}
              onPaste={(e) => {
                const items = e.clipboardData?.items;
                if (!items) return;
                const pastedImages: File[] = [];
                for (const item of items) {
                  if (item.kind === 'file' && item.type.startsWith('image/')) {
                    const file = item.getAsFile();
                    if (file) pastedImages.push(file);
                  }
                }
                if (pastedImages.length > 0) {
                  e.preventDefault();
                  void handleFilesAdded(pastedImages);
                }
              }}
              onKeyDown={handleKeyDown}
              className="max-h-[13rem] min-h-[38px] min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-[1rem] leading-relaxed text-ink placeholder:text-ink-3 outline-none disabled:opacity-50"
            />

            {controls.showSend ? (
              <button
                type="button"
                disabled={!canSend}
                onClick={() => handleSend()}
                className="mb-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition-colors hover:brightness-110 disabled:bg-track disabled:text-ink-3"
                aria-label={t('composer.send')}
                data-tip={t('composer.send')}
              >
                <ArrowRight className="h-4.5 w-4.5" />
              </button>
            ) : (
              <div className="mb-1 flex shrink-0 items-center gap-1">
                {controls.showStop && (
                  <button
                    type="button"
                    onClick={() => cancelActiveTurn(snapshot.sessionId)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-danger text-white transition-colors hover:bg-danger active:scale-95"
                    aria-label={t('composer.stop')}
                    data-tip={t('composer.stop')}
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canSendWhileBusy}
                  onClick={() => handleSend('queue')}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-veil text-ink-2 transition-colors hover:text-ink disabled:opacity-40"
                  aria-label={t('composer.queueSend')}
                  data-tip={t('composer.queueSend')}
                >
                  <Clock className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!canSendWhileBusy}
                  onClick={() => handleSend('interrupt')}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition-colors hover:brightness-110 disabled:bg-track disabled:text-ink-3"
                  aria-label={t('composer.interruptSend')}
                  data-tip={t('composer.interruptSend')}
                >
                  <Zap className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      </div>

      <ConfigPickerPopover
        option={editing?.option}
        anchorRect={editing?.rect}
        onSelect={(val) => {
          if (!editing) return;
          setConfigOption(snapshot.sessionId, editing.option.id, val);
        }}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}
