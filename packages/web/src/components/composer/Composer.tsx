import { useEffect, useMemo, useRef, useState } from 'react';
import type { ConfigOption, FileMatch, PromptMode } from '@agy-acp/shared';
import {
  ArrowRight,
  Bot,
  Brain,
  Check,
  ChevronUp,
  Clock,
  Compass,
  Cpu,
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
import { useIsDesktopBrowser } from '../../lib/device';
import { SafeImage } from '../common/SafeImage';
import { QuotaButton } from './QuotaButton';
import { SkipPermissionsToggle } from './SkipPermissionsToggle';
import {
  type DetectedTrigger,
  composerControls,
  contextLevel,
  detectTrigger,
  filterCommands,
  isComposerSendShortcut,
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
  planner: Compass,
  planner_model: Compass,
  executor: Cpu,
  executor_model: Cpu,
};

function getConfigOptionIcon(id: string): LucideIcon | undefined {
  if (CONFIG_ICONS[id]) return CONFIG_ICONS[id];
  const lower = id.toLowerCase();
  if (lower.includes('plan')) return Compass;
  if (lower.includes('exec')) return Cpu;
  return undefined;
}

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

const DRAFT_STORAGE_PREFIX = 'agy-acp:draft:';

function readStoredDraft(sessionId: string | null): string {
  if (!sessionId || typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(`${DRAFT_STORAGE_PREFIX}${sessionId}`) ?? '';
  } catch {
    return '';
  }
}

function writeStoredDraft(sessionId: string | null, value: string): void {
  if (!sessionId || typeof window === 'undefined') return;
  try {
    const key = `${DRAFT_STORAGE_PREFIX}${sessionId}`;
    if (value) {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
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

  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    if (!el.matches(':popover-open')) el.showPopover();
  }, [option, anchorRect]);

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
      className="popover-anchored z-50 flex flex-col overflow-hidden rounded-2xl border border-outline-variant/60 bg-surface-container shadow-level-2"
    >
      <div className="flex items-center justify-between border-b border-outline-variant px-4 py-3">
        <div className="min-w-0 pr-2">
          <h3 className="truncate text-title-small font-medium text-on-surface">{option.name}</h3>
          {option.description && (
            <p className="truncate text-body-small text-on-surface-variant">{option.description}</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => popoverRef.current?.hidePopover()}
          className="m3-touch m3-state-surface flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-surface-variant"
          aria-label={t('common.close')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-2.5 overflow-y-auto p-2.5">
        {grouped.map(([groupName, items]) => (
          <div key={groupName || '__default'} className="space-y-1">
            {groupName && (
              <div className="px-2.5 py-1 text-label-small font-medium tracking-wider text-on-surface-variant uppercase">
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
                  className={`m3-touch-y flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 py-2 text-left transition-colors ${
                    selected
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'm3-state-surface text-on-surface'
                  }`}
                >
                  <div className="min-w-0 pr-3">
                    <div className="truncate text-body-medium font-medium">{item.name}</div>
                    {item.description && (
                      <div className="line-clamp-2 text-body-small text-on-surface-variant">
                        {item.description}
                      </div>
                    )}
                  </div>
                  {selected && <Check className="h-4 w-4 shrink-0 text-primary" />}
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
  const [text, setText] = useState(() => readStoredDraft(activeSessionId));
  const [cursorPos, setCursorPos] = useState(0);
  const [isComposing, setIsComposing] = useState(false);
  const composingRef = useRef(false);

  const [files, setFiles] = useState<AttachedFile[]>([]);
  const [images, setImages] = useState<AttachedImage[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);

  const [trigger, setTrigger] = useState<DetectedTrigger | null>(null);
  const [fileResults, setFileResults] = useState<FileMatch[]>([]);
  const [fileLoading, setFileLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  // A phone gives the composer far less room than a desktop window, so the
  // controls around the input give up their padding and size there. Declared
  // with the other hooks: a hook after an early return would change the hook
  // order once a session loads.
  const isDesktop = useIsDesktopBrowser();

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerAnchorRef = useRef<HTMLDivElement | null>(null);
  const composerRootRef = useRef<HTMLDivElement | null>(null);
  const autocompleteRef = useRef<HTMLDivElement | null>(null);
  const lastCompositionEndAtRef = useRef(0);
  const configTriggerRefs = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    const restored = readStoredDraft(activeSessionId);
    setText(restored);
    setCursorPos(restored.length);
    setFiles([]);
    setImages([]);
    setTrigger(null);
    setFileResults([]);
    setLocalError(null);
    setEditing(null);
    setTrayOpen(false);
  }, [activeSessionId]);

  useEffect(() => {
    if (!activeSessionId) return;
    const timer = window.setTimeout(() => {
      writeStoredDraft(activeSessionId, text);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [activeSessionId, text]);

  useEffect(() => {
    const request = configPickerRequest;
    if (!request) return;
    const option = snapshot?.configOptions.find((opt) => opt.id === request.optionId);
    if (!option) {
      clearConfigPickerRequest();
      return;
    }
    const anchor = configTriggerRefs.current.get(request.optionId);
    if (!anchor) {
      // On a phone the option rows live inside the collapsed tray, so open it
      // first; the effect re-runs once the row is mounted.
      if (!isDesktop) {
        setTrayOpen(true);
        return;
      }
      clearConfigPickerRequest();
      return;
    }
    clearConfigPickerRequest();
    const rect = anchor.getBoundingClientRect();
    setEditing({ option, rect: { top: rect.top, left: rect.left } });
  }, [configPickerRequest, snapshot, clearConfigPickerRequest, isDesktop, trayOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(208, el.scrollHeight)}px`;
  }, [text]);

  /**
   * Publishes the composer height so floating surfaces (the snackbar) can sit
   * right above it instead of guessing a fixed offset.
   */
  useEffect(() => {
    const el = composerRootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const publish = () => {
      document.documentElement.style.setProperty('--composer-h', `${el.offsetHeight}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--composer-h');
    };
  }, []);

  useEffect(() => {
    if (isComposing) return;
    const detected = detectTrigger(text, cursorPos);
    setTrigger(detected);
    setActiveIndex(0);
  }, [text, cursorPos, isComposing]);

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

  const showPopover =
    !!snapshot &&
    !isComposing &&
    trigger !== null &&
    ((trigger.trigger === '/' && snapshot.availableCommands.length > 0) ||
      trigger.trigger === '@');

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
  const controls = composerControls(snapshot.status);
  const canSend = controls.showSend && hasDraft;
  const canSendWhileBusy = hasDraft;

  const describeConfigOption = (opt: ConfigOption) => ({
    shortLabel:
      opt.id === 'model'
        ? t('composer.configModel')
        : opt.id === 'thought_level'
          ? t('composer.configThought')
          : opt.id === 'mode'
            ? t('composer.configMode')
            : opt.name,
    currentLabel:
      opt.options.find((o) => o.value === opt.currentValue)?.name ?? opt.currentValue,
    Icon: getConfigOptionIcon(opt.id),
  });

  /** The option the phone's single chip shows: the model, else the first one. */
  const primaryOption =
    snapshot.configOptions.find((opt) => opt.id === 'model') ?? snapshot.configOptions[0];
  const primaryLabel = primaryOption ? describeConfigOption(primaryOption) : null;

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
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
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

    if (isComposerSendShortcut(e)) {
      e.preventDefault();
      const mode = resolveEnterSendMode(snapshot.status, hasDraft);
      if (mode) handleSend(mode);
    }
  };

  return (
    <div
      ref={composerRootRef}
      className="safe-bottom relative flex-none px-3 pt-2.5 @min-[40rem]:px-5"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length > 0) {
          void handleFilesAdded(e.dataTransfer.files);
        }
      }}
    >
      <div className="relative mx-auto w-full max-w-[56rem]" ref={composerAnchorRef}>
        {/* / or @ Autocomplete native popover */}
        <div
          ref={autocompleteRef}
          popover="auto"
          className="popover-anchored z-30 overflow-y-auto rounded-2xl border border-outline-variant/60 bg-surface-container shadow-level-2"
        >
          {trigger?.trigger === '/' ? (
            commandResults.length === 0 ? (
              <div className="px-3.5 py-3 text-body-small text-on-surface-variant">
                {t('composer.noCommands')}
              </div>
            ) : (
              commandResults.map((cmd, idx) => (
                <button
                  key={cmd.name}
                  type="button"
                  onClick={() => handleSelectCommand(cmd.name)}
                  className={`m3-touch-y flex min-h-[44px] w-full flex-col justify-center border-b border-outline-variant/40 px-3.5 py-2 text-left last:border-b-0 ${
                    idx === activeIndex
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'm3-state-surface text-on-surface'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-label-medium font-semibold text-primary">
                      /{cmd.name}
                    </span>
                    {cmd.inputHint && (
                      <span className="text-label-small text-on-surface-variant">
                        {cmd.inputHint}
                      </span>
                    )}
                  </div>
                  <div className="line-clamp-1 text-body-small text-on-surface-variant">
                    {cmd.description}
                  </div>
                </button>
              ))
            )
          ) : fileLoading ? (
            <div className="flex items-center gap-2 px-3.5 py-3 text-body-small text-on-surface-variant">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              {t('composer.searchingFiles')}
            </div>
          ) : fileResults.length === 0 ? (
            <div className="px-3.5 py-3 text-body-small text-on-surface-variant">
              {t('composer.noFiles')}
            </div>
          ) : (
            fileResults.map((f, idx) => (
              <button
                key={f.path}
                type="button"
                onClick={() => handleSelectFile(f)}
                className={`m3-touch-y flex min-h-[44px] w-full items-center justify-between gap-2 border-b border-outline-variant/40 px-3.5 py-2 text-left last:border-b-0 ${
                  idx === activeIndex
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'm3-state-surface text-on-surface'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-mono text-label-medium font-medium text-on-surface">
                    {f.name}
                  </div>
                  <div className="truncate font-mono text-label-small text-on-surface-variant">
                    {f.relativePath}
                  </div>
                </div>
                {f.rootIndex > 0 && (
                  <span className="shrink-0 rounded-full bg-surface-container-highest px-2 py-0.5 text-label-small text-on-surface-variant">
                    {t('composer.extraDir')}
                  </span>
                )}
              </button>
            ))
          )}
        </div>

        {/* Queued prompts tray */}
        {snapshot.queuedPrompts.length > 0 && (
          <div className="mb-2 rounded-2xl bg-surface-container p-2.5">
            <div className="flex items-center justify-between px-1 pb-1">
              <span className="text-label-medium font-medium text-on-surface-variant">
                {t('composer.queueTray')}
              </span>
              <button
                type="button"
                onClick={() => clearQueuedPrompts(snapshot.sessionId)}
                className="m3-touch-y m3-state-surface rounded-full px-2 py-0.5 text-label-medium font-medium text-primary"
              >
                {t('composer.queueClear')}
              </button>
            </div>
            {snapshot.queuedPrompts.map((q) => (
              <div key={q.messageId} className="flex items-center gap-2 px-1 py-0.5">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                <span
                  className="min-w-0 flex-1 truncate text-body-small text-on-surface"
                  data-tip={q.text}
                >
                  {q.text}
                </span>
                <button
                  type="button"
                  onClick={() => removeQueuedPrompt(snapshot.sessionId, q.messageId)}
                  className="m3-touch m3-state-surface shrink-0 rounded-full p-1 text-on-surface-variant"
                  aria-label={t('composer.queueRemove')}
                  data-tip={t('composer.queueRemove')}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* M3 Two-tier Floating Composer Shell */}
        <div className="rounded-sheet bg-surface-container-high pb-1.5 shadow-level-2">
          {/* Status bar row — a phone keeps one labelled chip plus a tray,
              because five bare 28px icons were neither legible nor tappable. */}
          {isDesktop ? (
            <div className="px-3 pt-1.5 pb-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]">
                  {snapshot.configOptions.map((opt) => {
                    const { shortLabel, currentLabel } = describeConfigOption(opt);
                    const isOpen = editing?.option.id === opt.id;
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
                        className={`m3-touch-y inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-0.5 text-label-medium transition-colors ${
                          isOpen
                            ? 'bg-secondary-container text-on-secondary-container'
                            : 'm3-state-surface text-on-surface-variant'
                        }`}
                      >
                        <span className="text-on-surface-variant">{shortLabel}</span>
                        <span className="max-w-[120px] truncate font-medium text-on-surface">
                          {currentLabel}
                        </span>
                        <ChevronUp className="h-3.5 w-3.5 shrink-0 text-on-surface-variant" />
                      </button>
                    );
                  })}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {snapshot.usage && (
                    <div className="flex shrink-0 items-center gap-2 text-label-small text-on-surface-variant">
                      <div className="h-1.5 w-10 overflow-hidden rounded-full bg-surface-container-highest">
                        <div
                          className={`h-full transition-all ${
                            contextLevel(snapshot.usage.used) === 'critical'
                              ? 'bg-error'
                              : contextLevel(snapshot.usage.used) === 'warn'
                                ? 'bg-warning'
                                : 'bg-primary'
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
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 px-2.5 pt-1 pb-0.5">
                {primaryOption && primaryLabel && (
                  <button
                    type="button"
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setEditing({
                        option: primaryOption,
                        rect: { top: rect.top, left: rect.left },
                      });
                    }}
                    aria-label={`${primaryLabel.shortLabel}: ${primaryLabel.currentLabel}`}
                    className="m3-touch-y m3-state-surface inline-flex min-h-[36px] min-w-0 max-w-[62%] items-center gap-1.5 rounded-lg px-2 text-label-medium"
                  >
                    {primaryLabel.Icon && (
                      <primaryLabel.Icon className="h-4 w-4 shrink-0 text-on-surface-variant" />
                    )}
                    <span className="truncate font-medium text-on-surface">
                      {primaryLabel.currentLabel}
                    </span>
                    <ChevronUp className="h-3.5 w-3.5 shrink-0 text-on-surface-variant" />
                  </button>
                )}

                <div className="flex shrink-0 items-center gap-1">
                  {snapshot.usage && (
                    <span className="text-label-small tabular-nums text-on-surface-variant">
                      {formatTokenCount(snapshot.usage.used)}/{formatTokenCount(snapshot.usage.size)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setTrayOpen((value) => !value)}
                    aria-expanded={trayOpen}
                    aria-label={t('composer.trayToggle')}
                    className="m3-touch-y m3-state-surface flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant"
                  >
                    <ChevronUp
                      className={`h-4 w-4 transition-transform duration-200 ${
                        trayOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>
              </div>

              {trayOpen && (
                <div className="mx-2.5 mb-1 rounded-2xl bg-surface-container p-2">
                  <div className="flex flex-col gap-0.5">
                    {snapshot.configOptions.map((opt) => {
                      const { shortLabel, currentLabel, Icon } = describeConfigOption(opt);
                      const isOpen = editing?.option.id === opt.id;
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
                          className={`m3-touch-y flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-3 text-left ${
                            isOpen
                              ? 'bg-secondary-container text-on-secondary-container'
                              : 'm3-state-surface'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {Icon && <Icon className="h-4 w-4 shrink-0 text-on-surface-variant" />}
                            <span className="truncate text-body-small text-on-surface-variant">
                              {shortLabel}
                            </span>
                          </span>
                          <span className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-body-small font-medium text-on-surface">
                              {currentLabel}
                            </span>
                            <ChevronUp className="h-3.5 w-3.5 shrink-0 text-on-surface-variant" />
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {snapshot.usage && (
                    <div className="mt-2 flex items-center gap-2 border-t border-outline-variant/40 px-1 pt-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-container-highest">
                        <div
                          className={`h-full transition-all ${
                            contextLevel(snapshot.usage.used) === 'critical'
                              ? 'bg-error'
                              : contextLevel(snapshot.usage.used) === 'warn'
                                ? 'bg-warning'
                                : 'bg-primary'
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
                      <span className="text-label-small tabular-nums text-on-surface-variant">
                        {formatTokenCount(snapshot.usage.used)}/{formatTokenCount(snapshot.usage.size)}
                      </span>
                    </div>
                  )}

                  <div className="mt-1 flex items-center justify-between gap-2 border-t border-outline-variant/40 px-1 pt-1">
                    <SkipPermissionsToggle sessionId={snapshot.sessionId} />
                    <QuotaButton modelId={currentModelId} />
                  </div>
                </div>
              )}
            </>
          )}

          {/* Input capsule nested inside the shell */}
          <div className="mx-1.5 rounded-field bg-surface-container-lowest px-2.5 pt-2 pb-1.5 transition-shadow focus-within:shadow-level-1">
            {(files.length > 0 || images.length > 0 || localError) && (
              <div className="mb-1.5 space-y-1.5 px-1">
                {localError && <div className="text-body-small text-error">{localError}</div>}
                {(files.length > 0 || images.length > 0) && (
                  <div className="flex flex-wrap gap-1.5">
                    {files.map((f) => (
                      <span
                        key={f.path}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-surface-container px-2.5 py-1 text-label-medium text-on-surface"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span className="max-w-[140px] truncate font-mono">{f.name}</span>
                        <button
                          type="button"
                          onClick={() => setFiles((prev) => prev.filter((x) => x.path !== f.path))}
                          className="m3-state-surface ml-0.5 rounded-full p-0.5 text-on-surface-variant"
                          aria-label={t('composer.removeFile', { name: f.name })}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    ))}
                    {images.map((img) => (
                      <div
                        key={img.id}
                        className="relative overflow-hidden rounded-lg bg-surface-container"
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
                          onClick={() =>
                            setImages((prev) => prev.filter((x) => x.id !== img.id))
                          }
                          className="absolute top-0.5 right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-inverse-surface text-inverse-on-surface transition-colors hover:bg-error hover:text-on-error"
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

            {/* Main input row */}
            <div className="flex items-end gap-1.5">
              <div className="flex shrink-0 items-center pb-0.5">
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
                  className={`m3-touch m3-state-surface flex h-10 w-10 items-center justify-center rounded-full text-on-surface-variant disabled:opacity-38`}
                  aria-label={t('composer.uploadImage')}
                  data-tip={t('composer.uploadImage')}
                >
                  <ImagePlus className="h-5 w-5" />
                </button>
              </div>

              <textarea
                ref={textareaRef}
                rows={1}
                value={text}
                disabled={controls.inputDisabled}
                placeholder={
                  isAwaitingPermission
                    ? t('composer.placeholderPermission')
                    : isDesktop
                      ? t('composer.placeholder')
                      : t('composer.placeholderCompact')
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
                className="max-h-[13rem] min-h-[40px] min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-body-large leading-relaxed text-on-surface placeholder:text-on-surface-variant outline-none disabled:opacity-38"
              />

              {controls.showSend ? (
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={() => handleSend()}
                  className="m3-touch m3-state-primary mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary disabled:bg-on-surface/12 disabled:text-on-surface/38"
                  aria-label={t('composer.send')}
                  data-tip={t('composer.send')}
                >
                  <ArrowRight className="h-5 w-5" />
                </button>
              ) : (
                <div className="mb-0.5 flex shrink-0 items-center gap-1">
                  {controls.showStop && (
                    <button
                      type="button"
                      onClick={() => cancelActiveTurn(snapshot.sessionId)}
                      className="m3-touch m3-state-tonal flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-error-container text-on-error-container"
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
                    className="m3-touch m3-state-tonal flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container disabled:bg-on-surface/12 disabled:text-on-surface/38"
                    aria-label={t('composer.queueSend')}
                    data-tip={t('composer.queueSend')}
                  >
                    <Clock className="h-4.5 w-4.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canSendWhileBusy}
                    onClick={() => handleSend('interrupt')}
                    className="m3-touch m3-state-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary disabled:bg-on-surface/12 disabled:text-on-surface/38"
                    aria-label={t('composer.interruptSend')}
                    data-tip={t('composer.interruptSend')}
                  >
                    <Zap className="h-4.5 w-4.5" />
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
