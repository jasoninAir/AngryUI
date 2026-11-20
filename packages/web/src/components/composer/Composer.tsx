import { useEffect, useMemo, useRef, useState } from 'react';
import type { ConfigOption, FileMatch } from '@agy-acp/shared';
import {
  AtSign,
  Check,
  ChevronUp,
  FileText,
  ImagePlus,
  Loader2,
  Send,
  Slash,
  Square,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { QuotaButton } from './QuotaButton';
import { SkipPermissionsToggle } from './SkipPermissionsToggle';
import {
  type DetectedTrigger,
  detectTrigger,
  filterCommands,
  isImeComposingEvent,
  replaceTriggerToken,
} from './composerUtils';

const CONFIG_LABELS: Record<string, string> = {
  model: '模型',
  thought_level: '思考',
  mode: '模式',
};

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

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageIfNeeded(file: File): Promise<{ mimeType: string; data: string }> {
  if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
    throw new Error('仅支持 PNG、JPEG、WebP 格式图片');
  }

  if (file.size <= MAX_IMAGE_BYTES) {
    return {
      mimeType: file.type,
      data: await blobToBase64(file),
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
    if (!ctx) throw new Error('无法初始化图片压缩上下文');
    ctx.drawImage(bitmap, 0, 0, width, height);

    const targetMime = file.type === 'image/png' ? 'image/jpeg' : file.type;
    for (const quality of [0.85, 0.7, 0.5]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, targetMime, quality),
      );
      if (blob && blob.size <= MAX_IMAGE_BYTES) {
        return {
          mimeType: targetMime,
          data: await blobToBase64(blob),
        };
      }
    }
    throw new Error('图片体积超过 5 MB 限制，请换用更小图片');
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

function ConfigPickerPopover({
  option,
  anchorRect,
  onSelect,
  onClose,
}: {
  option: ConfigOption;
  anchorRect: AnchorRect;
  onSelect: (value: string) => void;
  onClose: () => void;
}) {
  const grouped = useMemo(() => {
    const groups = new Map<string, typeof option.options>();
    for (const item of option.options) {
      const key = item.group || '';
      const arr = groups.get(key) ?? [];
      arr.push(item);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [option.options]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
  const isNarrow = vw < 480;
  const popoverWidth = isNarrow ? vw - 24 : Math.min(340, vw - 24);
  const left = isNarrow
    ? 12
    : Math.max(12, Math.min(anchorRect.left, vw - popoverWidth - 12));
  const bottom = Math.max(12, vh - anchorRect.top + 8);
  const maxHeight = Math.max(160, Math.min(400, anchorRect.top - 24));

  return (
    <div className="fixed inset-0 z-50" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          left,
          bottom,
          width: popoverWidth,
          maxHeight,
        }}
        className="flex flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl shadow-black/60"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5">
          <div className="min-w-0 pr-2">
            <h3 className="truncate text-xs font-semibold text-white">{option.name}</h3>
            {option.description && (
              <p className="truncate text-[11px] text-slate-400">{option.description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2.5 overflow-y-auto p-2.5">
          {grouped.map(([groupName, items]) => (
            <div key={groupName || '__default'} className="space-y-1">
              {groupName && (
                <div className="px-2 py-0.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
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
                        ? 'border border-sky-500/40 bg-sky-500/15 text-sky-100'
                        : 'border border-transparent bg-slate-800/40 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <div className="min-w-0 pr-3">
                      <div className="truncate text-xs font-medium">{item.name}</div>
                      {item.description && (
                        <div className="line-clamp-2 text-[11px] text-slate-400">
                          {item.description}
                        </div>
                      )}
                    </div>
                    {selected && <Check className="h-4 w-4 shrink-0 text-sky-400" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Composer() {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const sendPrompt = useAppStore((s) => s.sendPrompt);
  const cancelActiveTurn = useAppStore((s) => s.cancelActiveTurn);
  const setConfigOption = useAppStore((s) => s.setConfigOption);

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
  const lastCompositionEndAtRef = useRef(0);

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

  // Auto-resize textarea height
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(144, el.scrollHeight)}px`;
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

  if (!snapshot) return null;

  const isRunning = snapshot.status === 'running';
  const isAwaitingPermission = snapshot.status === 'awaiting_permission';
  const isError = snapshot.status === 'error';
  const canSend =
    !isRunning &&
    !isAwaitingPermission &&
    !isError &&
    (text.trim().length > 0 || files.length > 0 || images.length > 0);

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
      setLocalError(`单条消息最多附加 ${MAX_IMAGES_PER_PROMPT} 张图片`);
      return;
    }

    for (const item of items.slice(0, remainingSlots)) {
      try {
        const compressed = await compressImageIfNeeded(item);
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
        setLocalError(err instanceof Error ? err.message : '图片处理失败');
      }
    }
    if (items.length > remainingSlots) {
      setLocalError(`单条消息最多附加 ${MAX_IMAGES_PER_PROMPT} 张图片，已截取前 ${remainingSlots} 张`);
    }
  };

  const handleSend = () => {
    if (!canSend) return;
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

    void sendPrompt(currentText, currentFiles, currentImages);
  };

  const showPopover =
    !isComposing &&
    trigger !== null &&
    ((trigger.trigger === '/' && snapshot.availableCommands.length > 0) ||
      trigger.trigger === '@');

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
      handleSend();
    }
  };

  const insertHelperTrigger = (char: '/' | '@') => {
    const el = textareaRef.current;
    const prefix = text.length > 0 && !/\s$/.test(text) ? ' ' : '';
    const nextText = `${text}${prefix}${char}`;
    const nextPos = nextText.length;
    setText(nextText);
    setCursorPos(nextPos);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(nextPos, nextPos);
    });
  };

  return (
    <div
      className="safe-bottom relative flex-none border-t border-line bg-canvas/85 px-3 pt-3 pb-3 backdrop-blur-xl sm:px-5"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length > 0) {
          void handleFilesAdded(e.dataTransfer.files);
        }
      }}
    >
      {/* / or @ Autocomplete Popover */}
      {showPopover && (
        <div className="absolute right-2.5 bottom-full left-2.5 z-30 mb-1.5 max-h-60 overflow-y-auto rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl sm:right-3 sm:left-3">
          {trigger?.trigger === '/' ? (
            commandResults.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-400">未找到匹配的命令或技能</div>
            ) : (
              commandResults.map((cmd, idx) => (
                <button
                  key={cmd.name}
                  type="button"
                  onClick={() => handleSelectCommand(cmd.name)}
                  className={`flex min-h-[44px] w-full flex-col justify-center border-b border-slate-800/60 px-3 py-2 text-left last:border-b-0 ${
                    idx === activeIndex ? 'bg-sky-500/20' : 'hover:bg-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-sky-300">
                      /{cmd.name}
                    </span>
                    {cmd.inputHint && (
                      <span className="text-[11px] text-slate-500">{cmd.inputHint}</span>
                    )}
                  </div>
                  <div className="line-clamp-1 text-[11px] text-slate-400">{cmd.description}</div>
                </button>
              ))
            )
          ) : fileLoading ? (
            <div className="flex items-center gap-2 px-3 py-3 text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              检索工作区文件...
            </div>
          ) : fileResults.length === 0 ? (
            <div className="px-3 py-3 text-xs text-slate-400">未找到匹配的工作区文件</div>
          ) : (
            fileResults.map((f, idx) => (
              <button
                key={f.path}
                type="button"
                onClick={() => handleSelectFile(f)}
                className={`flex min-h-[44px] w-full items-center justify-between gap-2 border-b border-slate-800/60 px-3 py-2 text-left last:border-b-0 ${
                  idx === activeIndex ? 'bg-sky-500/20' : 'hover:bg-slate-800'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-mono text-xs font-medium text-slate-100">
                    {f.name}
                  </div>
                  <div className="truncate font-mono text-[10px] text-slate-400">
                    {f.relativePath}
                  </div>
                </div>
                {f.rootIndex > 0 && (
                  <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                    附加目录
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}

      {/* Attached file chips & image previews */}
      {(files.length > 0 || images.length > 0 || localError) && (
        <div className="mb-2 space-y-1.5">
          {localError && <div className="text-xs text-rose-400">{localError}</div>}
          {(files.length > 0 || images.length > 0) && (
            <div className="flex flex-wrap gap-1.5">
              {files.map((f) => (
                <span
                  key={f.path}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-xs text-sky-200"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" />
                  <span className="max-w-[140px] truncate font-mono">{f.name}</span>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((x) => x.path !== f.path))}
                    className="ml-0.5 rounded p-0.5 hover:bg-sky-500/20"
                    aria-label={`移除文件 ${f.name}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              {images.map((img) => (
                <div
                  key={img.id}
                  className="relative overflow-hidden rounded-lg border border-slate-700 bg-slate-900"
                >
                  <img
                    src={img.previewUrl}
                    alt={img.name}
                    className="h-12 w-12 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setImages((prev) => prev.filter((x) => x.id !== img.id))}
                    className="absolute top-0.5 right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white hover:bg-rose-600"
                    aria-label="移除图片"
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
      <div className="flex items-end gap-1 rounded-xl border border-line bg-surface/70 px-1.5 py-1 transition-colors focus-within:border-line-strong">
        <div className="flex shrink-0 items-center">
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
            disabled={isAwaitingPermission}
            onClick={() => fileInputRef.current?.click()}
            className="flex h-10 w-9 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-white/5 hover:text-ink disabled:opacity-40"
            aria-label="上传图片"
            title="上传图片"
          >
            <ImagePlus className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            disabled={isAwaitingPermission}
            onClick={() => insertHelperTrigger('/')}
            className="flex h-10 w-8 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-white/5 hover:text-ink disabled:opacity-40"
            aria-label="插入命令"
            title="/ 命令与技能"
          >
            <Slash className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={isAwaitingPermission}
            onClick={() => insertHelperTrigger('@')}
            className="flex h-10 w-8 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-white/5 hover:text-ink disabled:opacity-40"
            aria-label="引用文件"
            title="@ 引用文件"
          >
            <AtSign className="h-4 w-4" />
          </button>
        </div>

        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          disabled={isAwaitingPermission}
          placeholder={
            isAwaitingPermission
              ? '请先处理上方的权限审批...'
              : '输入指令（/ 技能 · @ 文件）'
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
          className="max-h-40 min-h-[44px] min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] leading-relaxed text-ink placeholder:text-ink-3 outline-none disabled:opacity-50"
        />

        {isRunning ? (
          <button
            type="button"
            onClick={() => cancelActiveTurn(snapshot.sessionId)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-500 text-white transition-colors hover:bg-rose-400 active:scale-95"
            aria-label="停止生成"
            title="停止生成"
          >
            <Square className="h-4 w-4 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            disabled={!canSend}
            onClick={handleSend}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-canvas transition-colors hover:brightness-110 disabled:bg-white/10 disabled:text-ink-3"
            aria-label="发送"
          >
            <Send className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Bottom Session Controls: Model, Thought Level, Execution Mode + Context Usage + Quota */}
      <div className="mt-2.5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-0.5 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]">
          {snapshot.configOptions.map((opt) => {
            const currentLabel =
              opt.options.find((o) => o.value === opt.currentValue)?.name ?? opt.currentValue;
            const shortLabel = CONFIG_LABELS[opt.id] ?? opt.name;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setEditing((prev) =>
                    prev?.option.id === opt.id
                      ? null
                      : { option: opt, rect: { top: rect.top, left: rect.left } },
                  );
                }}
                className={`inline-flex min-h-[28px] shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11px] transition-colors ${
                  editing?.option.id === opt.id
                    ? 'bg-white/[0.07] text-ink'
                    : 'text-ink-2 hover:bg-white/[0.04] hover:text-ink'
                }`}
              >
                <span className="text-ink-3">{shortLabel}</span>
                <span className="max-w-[120px] truncate font-medium text-ink">{currentLabel}</span>
                <ChevronUp className="h-3 w-3 text-ink-3" />
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {snapshot.usage && (
            <div className="flex shrink-0 items-center gap-2 text-[11px] text-ink-3">
              <div className="h-1 w-10 overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full transition-all ${
                    snapshot.usage.size > 0 &&
                    snapshot.usage.used / snapshot.usage.size > 0.85
                      ? 'bg-rose-500'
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

      {editing && (
        <ConfigPickerPopover
          option={editing.option}
          anchorRect={editing.rect}
          onSelect={(val) => setConfigOption(snapshot.sessionId, editing.option.id, val)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
