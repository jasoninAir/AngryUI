import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, MessageBlock, PendingPermission } from '@agy-acp/shared';
import {
  AlertCircle,
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  FileCode2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import {
  describeActivity,
  groupMessageBlocks,
  isActivityRunning,
  type ActivityBlock,
} from './activityGroups';
import { shouldFocusNewContent } from './chatScroll';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer';
import { ScrollablePre } from '../markdown/ScrollablePre';
import { LogoLoader } from '../common/LogoLoader';
import { SafeImage } from '../common/SafeImage';
import { copyToClipboard, toPlainText } from '../../lib/copyText';
import { useAutoHideScrollbar } from '../../lib/useAutoHideScrollbar';
import { useReadingOutline } from '../../lib/useReadingOutline';
import { useT } from '../../i18n';

/** How many messages are rendered when a session is first opened. */
const INITIAL_VISIBLE_MESSAGES = 12;
/** How many extra messages are pulled in each time the user scrolls to the top. */
const MESSAGE_PAGE_SIZE = 12;

function ThinkingBlock({
  text,
  autoCollapse,
}: {
  text: string;
  autoCollapse: boolean;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(!autoCollapse);
  const detailsRef = useRef<HTMLDetailsElement | null>(null);

  useEffect(() => {
    if (detailsRef.current) detailsRef.current.open = !autoCollapse;
  }, [autoCollapse]);

  return (
    <details
      ref={detailsRef}
      className="py-0.5"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="m3-touch-y flex min-h-[32px] w-full cursor-pointer list-none items-center gap-2 text-left text-label-medium text-on-surface-variant transition-colors hover:text-on-surface">
        <span className="shrink-0 font-medium">{t('chat.thinking')}</span>
        {!expanded && (
          <span className="min-w-0 flex-1 truncate">{t('chat.thinkingInProgress')}</span>
        )}
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-on-surface-variant" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-on-surface-variant" />
        )}
      </summary>
      {expanded && (
        <div className="mt-1 whitespace-pre-wrap text-body-small leading-relaxed text-on-surface-variant">
          {text}
        </div>
      )}
    </details>
  );
}

function ToolCallCard({ block }: { block: Extract<MessageBlock, { type: 'tool_call' }> }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement | null>(null);

  const statusBadge =
    block.status === 'completed' ? (
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
    ) : block.status === 'failed' ? (
      <XCircle className="h-3.5 w-3.5 shrink-0 text-error" />
    ) : (
      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
    );

  const summaryHint = useMemo(() => {
    if (block.locations && block.locations.length > 0) {
      return block.locations[0]!.path;
    }
    if (block.rawInput && typeof block.rawInput === 'object') {
      const inp = block.rawInput as Record<string, unknown>;
      if (typeof inp.command === 'string') return inp.command;
      if (typeof inp.path === 'string') return inp.path;
      if (typeof inp.TargetFile === 'string') return inp.TargetFile;
    }
    return undefined;
  }, [block.locations, block.rawInput]);

  return (
    <details
      ref={detailsRef}
      className="py-0.5"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="m3-touch-y flex min-h-[32px] w-full cursor-pointer list-none items-center gap-2 text-left text-label-medium transition-colors hover:text-on-surface">
        {statusBadge}
        <span className="shrink-0 font-medium text-on-surface-variant">
          {t('chat.toolKicker')}
        </span>
        <span className="min-w-0 flex-1 truncate text-on-surface">
          {block.title || t('chat.toolCallDefault')}
        </span>
        {summaryHint && (
          <span className="hidden truncate font-mono text-label-small text-on-surface-variant @min-[40rem]:inline">
            {summaryHint}
          </span>
        )}
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-on-surface-variant" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-on-surface-variant" />
        )}
      </summary>

      {expanded && (
        <div className="mt-1.5 space-y-2 text-body-small">
          {summaryHint && (
            <div className="truncate font-mono text-on-surface-variant">
              {t('chat.toolTarget', { path: summaryHint })}
            </div>
          )}
          {block.rawInput !== undefined && (
            <div>
              <div className="mb-1 text-label-medium text-on-surface-variant">
                {t('chat.toolInput')}
              </div>
              <ScrollablePre
                label={t('md.codeBlockRegion', { lang: 'json' })}
                className="max-h-40 overflow-auto rounded-xl border border-code-line bg-code-bg p-2.5 font-mono text-body-small text-code-ink"
              >
                {typeof block.rawInput === 'string'
                  ? block.rawInput
                  : JSON.stringify(block.rawInput, null, 2)}
              </ScrollablePre>
            </div>
          )}
          {block.rawOutput !== undefined && (
            <div>
              <div className="mb-1 text-label-medium text-on-surface-variant">
                {t('chat.toolOutput')}
              </div>
              <ScrollablePre
                label={t('md.codeBlockRegion', { lang: 'json' })}
                className="max-h-48 overflow-auto rounded-xl border border-code-line bg-code-bg p-2.5 font-mono text-body-small text-code-ink"
              >
                {typeof block.rawOutput === 'string'
                  ? block.rawOutput
                  : JSON.stringify(block.rawOutput, null, 2)}
              </ScrollablePre>
            </div>
          )}
          {block.content !== undefined && (
            <div>
              <div className="mb-1 text-label-medium text-on-surface-variant">
                {t('chat.toolContent')}
              </div>
              <ScrollablePre
                label={t('md.codeBlockRegion', { lang: 'json' })}
                className="max-h-48 overflow-auto rounded-xl border border-code-line bg-code-bg p-2.5 font-mono text-body-small text-code-ink"
              >
                {typeof block.content === 'string'
                  ? block.content
                  : JSON.stringify(block.content, null, 2)}
              </ScrollablePre>
            </div>
          )}
        </div>
      )}
    </details>
  );
}

function UnknownEventBlock({
  block,
}: {
  block: Extract<MessageBlock, { type: 'unknown_event' }>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="my-2 overflow-hidden rounded-2xl border border-warning/40 bg-warning-container text-body-small text-on-warning-container">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="m3-touch-y flex min-h-[40px] w-full items-center justify-between px-3.5 py-2 text-left font-medium"
      >
        <span>{t('chat.unknownEvent', { type: block.rawType })}</span>
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      </button>
      {open && (
        <ScrollablePre
          label={t('md.codeBlockRegion', { lang: 'json' })}
          className="max-h-40 overflow-auto border-t border-warning/30 p-3 font-mono text-label-small text-on-warning-container"
        >
          {JSON.stringify(block.payload, null, 2)}
        </ScrollablePre>
      )}
    </div>
  );
}

function CompactionBlock({
  block,
}: {
  block: Extract<MessageBlock, { type: 'compaction' }>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const running = block.status === 'in_progress';
  const failed = block.status === 'failed';
  const hasSummary = Boolean(block.text && block.text.trim());
  const tone = failed
    ? 'border-error/40 bg-error-container text-on-error-container'
    : 'border-outline-variant bg-surface-container text-on-surface';

  return (
    <div className={`my-2 overflow-hidden rounded-2xl border text-body-small ${tone}`}>
      <button
        type="button"
        disabled={!hasSummary && !block.error}
        onClick={() => setOpen((v) => !v)}
        className="m3-touch-y flex min-h-[40px] w-full items-center gap-2 px-3.5 py-2 text-left font-medium disabled:cursor-default"
      >
        {running ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
        ) : (
          <Archive className="h-4 w-4 shrink-0" />
        )}
        <span className="min-w-0 flex-1">
          {running
            ? t('chat.compactionRunning')
            : failed
              ? t('chat.compactionFailed')
              : t('chat.compactionDone')}
        </span>
        {(hasSummary || block.error) &&
          (open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />)}
      </button>
      {block.error && (
        <div className="border-t border-current/20 px-3.5 py-2 text-label-small opacity-90">
          {block.error}
        </div>
      )}
      {open && hasSummary && (
        <div className="border-t border-current/20 px-3.5 py-2">
          <MarkdownRenderer content={block.text!} />
        </div>
      )}
    </div>
  );
}

function NoticeBlock({ block }: { block: Extract<MessageBlock, { type: 'notice' }> }) {
  const tone =
    block.level === 'error'
      ? 'border-error/40 bg-error-container text-on-error-container'
      : block.level === 'warning'
        ? 'border-warning/40 bg-warning-container text-on-warning-container'
        : 'border-outline-variant bg-surface-container text-on-surface';
  return (
    <div className={`my-2 rounded-2xl border px-3.5 py-2 text-body-small ${tone}`}>
      <div className="font-medium">{block.title}</div>
      {block.description && <div className="mt-0.5 opacity-90">{block.description}</div>}
    </div>
  );
}

function ActivityGroupView({
  blocks,
  isActiveTurn,
}: {
  blocks: ActivityBlock[];
  isActiveTurn: boolean;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const running = isActivityRunning(blocks);
  const { thoughts, tools } = describeActivity(blocks);
  const parts: string[] = [];
  if (thoughts > 0) parts.push(t('chat.activityThinking'));
  if (tools > 0) parts.push(t('chat.activityTools', { count: tools }));
  const label = parts.join(' · ') || t('chat.activityProcess');

  return (
    <details
      ref={detailsRef}
      open={expanded}
      className="trace my-3"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="m3-touch-y flex min-h-[32px] cursor-pointer list-none items-center gap-2 text-left text-label-medium text-on-surface-variant transition-colors hover:text-on-surface">
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        )}
        {running ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
        ) : (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-on-surface-variant" />
        )}
        <span className="font-medium">{label}</span>
      </summary>
      {expanded && (
        <div className="mt-1.5 space-y-1.5">
          {blocks.map((block) =>
            block.type === 'thought' ? (
              <ThinkingBlock key={block.id} text={block.text} autoCollapse={!isActiveTurn} />
            ) : (
              <ToolCallCard key={block.id} block={block} />
            ),
          )}
        </div>
      )}
    </details>
  );
}

function useCopiedFlag(): [boolean, (flag: boolean) => void] {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return [copied, setCopied];
}

/** Copy button row under a sent user message, for resending after a failure. */
function UserMessageActions({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useCopiedFlag();

  if (!text) return null;

  return (
    <div className="flex items-center justify-end gap-1 pt-0.5">
      <button
        type="button"
        onClick={() => void copyToClipboard(text).then(setCopied)}
        className="m3-touch-y m3-state-surface inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-2.5 py-0.5 text-label-medium text-on-surface-variant"
        aria-label={t('chat.copySent')}
        data-tip={t('chat.copySent')}
      >
        {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
        <span>{copied ? t('common.copied') : t('common.copy')}</span>
      </button>
    </div>
  );
}

/** Copy control (Markdown by default, plain text via dropdown) plus the model id used. */
function ReplyActions({ text, modelId }: { text: string; modelId?: string }) {
  const t = useT();
  const [copied, setCopied] = useCopiedFlag();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const onToggle = (event: Event) => {
      setMenuOpen((event as ToggleEvent).newState === 'open');
    };
    el.addEventListener('toggle', onToggle);
    return () => el.removeEventListener('toggle', onToggle);
  }, []);

  const toggleMenu = () => {
    const el = menuRef.current;
    const trigger = triggerRef.current;
    if (!el || !trigger) return;
    if (el.matches(':popover-open')) {
      el.hidePopover();
      return;
    }
    const rect = trigger.getBoundingClientRect();
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.bottom + 4}px`;
    el.showPopover();
  };

  const copyAs = (format: 'markdown' | 'text') => {
    menuRef.current?.hidePopover();
    const payload = format === 'text' ? toPlainText(text) : text;
    void copyToClipboard(payload).then(setCopied);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative inline-flex items-center">
        <button
          type="button"
          onClick={() => copyAs('markdown')}
          className="m3-touch-y m3-state-surface inline-flex min-h-[32px] items-center gap-1.5 rounded-l-full px-2.5 py-0.5 text-label-medium text-on-surface-variant"
          aria-label={t('chat.copyReply')}
          data-tip={t('chat.copyReply')}
        >
          {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? t('common.copied') : t('common.copy')}</span>
        </button>
        <button
          type="button"
          ref={triggerRef}
          onClick={toggleMenu}
          className="m3-touch-y m3-state-surface inline-flex min-h-[32px] items-center justify-center rounded-r-full px-1.5 py-0.5 text-on-surface-variant"
          aria-label={t('chat.copyReply')}
          aria-haspopup="true"
          aria-expanded={menuOpen}
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        <div
          ref={menuRef}
          popover="auto"
          className="popover-anchored z-30 min-w-[11rem] overflow-hidden rounded-xl border border-outline-variant/60 bg-surface-container py-1 shadow-level-2"
        >
          <button
            type="button"
            onClick={() => copyAs('markdown')}
            className="m3-touch-y m3-state-surface flex min-h-[40px] w-full items-center px-3.5 text-left text-body-small text-on-surface"
          >
            {t('chat.copyMarkdown')}
          </button>
          <button
            type="button"
            onClick={() => copyAs('text')}
            className="m3-touch-y m3-state-surface flex min-h-[40px] w-full items-center px-3.5 text-left text-body-small text-on-surface"
          >
            {t('chat.copyPlainText')}
          </button>
        </div>
      </div>
      {modelId && (
        <span className="inline-flex min-h-[24px] items-center rounded-md bg-surface-container-high px-2 py-0.5 font-mono text-label-small text-on-surface-variant">
          {modelId}
        </span>
      )}
    </div>
  );
}

function AssistantMessageView({
  msg,
  isActiveTurn,
  fallbackModelId,
}: {
  msg: ChatMessage;
  isActiveTurn: boolean;
  fallbackModelId?: string;
}) {
  const t = useT();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const blocks = msg.blocks ?? [];
  const items = useMemo(() => groupMessageBlocks(blocks), [blocks]);
  const replyText = useMemo(
    () => blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n'),
    [blocks],
  );
  const lastTextId = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i]!;
      if (item.kind === 'text') return item.block.id;
    }
    return null;
  }, [items]);
  const modelId = msg.modelId ?? fallbackModelId;

  return (
    <div className="min-w-0 space-y-1">
      {items.map((item) => {
        if (item.kind === 'activity') {
          return (
            <ActivityGroupView
              key={item.blocks[0]!.id}
              blocks={item.blocks}
              isActiveTurn={isActiveTurn}
            />
          );
        }
        if (item.kind === 'unknown') {
          return <UnknownEventBlock key={item.block.id} block={item.block} />;
        }
        if (item.kind === 'compaction') {
          return <CompactionBlock key={item.block.id} block={item.block} />;
        }
        if (item.kind === 'notice') {
          return <NoticeBlock key={item.block.id} block={item.block} />;
        }
        if (item.kind === 'image') {
          const b = item.block;
          const src = b.data
            ? `data:${b.mimeType};base64,${b.data}`
            : b.uri &&
                activeSessionId &&
                (b.uri.startsWith('file://') ||
                  (!b.uri.startsWith('http://') &&
                    !b.uri.startsWith('https://') &&
                    !b.uri.startsWith('data:')))
              ? `/api/sessions/${encodeURIComponent(activeSessionId)}/asset?path=${encodeURIComponent(b.uri)}`
              : b.uri;
          if (!src) return null;
          return (
            <div key={b.id} className="my-2">
              <SafeImage
                lazy
                zoomable
                src={src}
                alt={b.alt || 'image'}
                className="max-h-96 max-w-full rounded-xl border border-outline-variant object-contain"
              />
            </div>
          );
        }
        return (
          <div key={item.block.id}>
            <MarkdownRenderer content={item.block.text} />
            {item.block.id === lastTextId && isActiveTurn && (
              <div className="mt-2 flex items-center gap-2 text-label-medium text-on-surface-variant">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                <span>{t('chat.streaming')}</span>
              </div>
            )}
            {item.block.id === lastTextId && !isActiveTurn && (
              <div className="mt-2">
                <ReplyActions text={replyText} modelId={modelId} />
                {!msg.modelId && modelId && (
                  <div className="mt-1 text-label-small text-on-surface-variant">
                    {t('chat.modelFallbackHint')}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {!isActiveTurn && msg.stopReason === 'cancelled' && (
        <div className="text-label-small text-on-surface-variant">{t('chat.interrupted')}</div>
      )}
      {isActiveTurn && blocks.length === 0 && (
        <div className="flex items-center gap-2 py-2 text-body-small text-on-surface-variant">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span>{t('chat.agentThinking')}</span>
        </div>
      )}
    </div>
  );
}

function StickyPermissionCard({ permission }: { permission: PendingPermission }) {
  const t = useT();
  const respondPermission = useAppStore((s) => s.respondPermission);
  const wsStatus = useAppStore((s) => s.wsStatus);
  const pendingCount = useAppStore((s) => {
    const snap = s.snapshots[permission.sessionId];
    return snap?.pendingPermissions?.length ?? (snap?.pendingPermission ? 1 : 0);
  });
  const [submittedRequestId, setSubmittedRequestId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const isSubmitting = submittedRequestId === permission.requestId;

  useEffect(() => {
    if (wsStatus !== 'connected') {
      setSubmittedRequestId(null);
    }
  }, [wsStatus]);

  const detailText = useMemo(() => {
    if (permission.toolCall.rawInput !== undefined) {
      return typeof permission.toolCall.rawInput === 'string'
        ? permission.toolCall.rawInput
        : JSON.stringify(permission.toolCall.rawInput, null, 2);
    }
    if (permission.toolCall.locations?.length) {
      return permission.toolCall.locations.map((l) => l.path).join(', ');
    }
    return '';
  }, [permission]);

  const detailExcerpt = useMemo(() => {
    const limit = 1200;
    if (detailText.length <= limit) return detailText;
    return `${detailText.slice(0, limit)}\n${t('chat.permissionTruncated', { count: detailText.length - limit })}`;
  }, [detailText, t]);

  return (
    <div className="mx-3 mb-2 shrink-0">
      <div className="flex max-h-[38dvh] flex-col overflow-hidden rounded-2xl border border-error/40 bg-surface-container-high shadow-level-2">
        <div className="flex items-start gap-2.5 px-4 pt-3.5">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 animate-pulse text-error" />
          <div className="min-w-0 flex-1">
            <div
              className={`text-title-small leading-snug font-medium break-words text-on-surface ${
                expanded ? '' : 'line-clamp-2'
              }`}
            >
              {t('chat.permissionNeeded', {
                title:
                  permission.toolCall.title ||
                  permission.toolCall.kind ||
                  t('chat.permissionDefault'),
              })}
            </div>
            <div className="mt-1 flex items-center gap-2">
              {pendingCount > 1 && (
                <span className="rounded-full bg-error-container px-2 py-0.5 text-label-small font-medium text-on-error-container">
                  {t('chat.permissionPending', { i: 1, total: pendingCount })}
                </span>
              )}
              {detailText && (
                <button
                  type="button"
                  onClick={() => setExpanded((value) => !value)}
                  aria-expanded={expanded}
                  className="m3-touch-y m3-state-surface inline-flex min-h-[32px] items-center gap-1 rounded-full px-2 text-label-medium text-primary"
                >
                  <span className="truncate">
                    {expanded
                      ? t('chat.permissionHideDetails')
                      : t('chat.permissionShowDetails')}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                      expanded ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}
            </div>
          </div>
        </div>

        {detailExcerpt && (
          <div
            className={`min-h-0 flex-1 overflow-y-auto px-4 pt-2.5 ${
              expanded ? '' : 'max-h-24'
            }`}
          >
            <ScrollablePre
              label={t('md.codeBlockRegion', { lang: 'json' })}
              className="overflow-x-auto rounded-xl border border-code-line bg-code-bg p-2.5 font-mono text-body-small break-words text-code-ink"
            >
              {detailExcerpt}
            </ScrollablePre>
          </div>
        )}

        <div className="flex shrink-0 gap-2 overflow-x-auto px-4 py-3">
          {permission.options.map((opt) => {
            const isReject = opt.kind.includes('reject');
            const isAllow = opt.kind.includes('allow');
            return (
              <button
                key={opt.optionId}
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  const sent = respondPermission(
                    permission.sessionId,
                    permission.requestId,
                    opt.optionId,
                  );
                  if (sent) {
                    setSubmittedRequestId(permission.requestId);
                  }
                }}
                data-tip={opt.name}
                className={`m3-touch inline-flex min-h-[40px] max-w-[80%] shrink-0 items-center rounded-full px-4 text-label-large font-medium disabled:opacity-38 ${
                  isReject
                    ? 'm3-state-tonal bg-error-container text-on-error-container'
                    : isAllow
                      ? 'm3-state-primary bg-primary text-on-primary'
                      : 'm3-state-surface border border-outline bg-transparent text-on-surface'
                }`}
              >
                <span className="truncate">{opt.name}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ChatStream() {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const loadingSessionId = useAppStore((s) => s.loadingSessionId);
  const loadingEarlierMessages = useAppStore((s) => s.loadingEarlierMessages);
  const loadEarlierMessages = useAppStore((s) => s.loadEarlierMessages);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const recoverErroredSession = useAppStore((s) => s.recoverErroredSession);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const chatScroll = useAutoHideScrollbar<HTMLDivElement>({ ref: scrollRef });
  const [stickToBottom, setStickToBottom] = useState(true);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_MESSAGES);
  const [distanceFromBottom, setDistanceFromBottom] = useState(0);
  const [distanceFromTop, setDistanceFromTop] = useState(0);
  /** The scroll offset of the previous scroll event, to tell a reader's own
   * upward scroll apart from a programmatic one. */
  const previousScrollTopRef = useRef(0);

  const snapshot = activeSessionId ? snapshots[activeSessionId] : undefined;
  const sessionModelId =
    snapshot?.configOptions.find((opt) => opt.id === 'model')?.currentValue ?? undefined;

  const totalMessages = snapshot?.messages.length ?? 0;
  const hiddenCount = Math.max(0, totalMessages - visibleCount);
  const firstVisibleIndex = hiddenCount;
  const visibleMessages = useMemo(
    () => (snapshot?.messages ?? []).slice(firstVisibleIndex),
    [snapshot?.messages, firstVisibleIndex],
  );

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_MESSAGES);
    setStickToBottom(true);
    setDistanceFromBottom(0);
    setDistanceFromTop(0);
    previousLatestIdRef.current = undefined;
  }, [activeSessionId]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    setStickToBottom(true);
  }, []);

  const scrollToTop = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: 0, behavior });
    setStickToBottom(false);
  }, []);

  const loadMore = useCallback(() => {
    if (hiddenCount > 0) {
      setVisibleCount((count) => count + MESSAGE_PAGE_SIZE);
      return;
    }
    if (snapshot?.hasMoreMessages && activeSessionId) {
      setVisibleCount((count) => count + 40);
      void loadEarlierMessages(activeSessionId);
    }
  }, [hiddenCount, snapshot?.hasMoreMessages, activeSessionId, loadEarlierMessages]);

  /**
   * Follows the conversation as it grows.
   *
   * The reader is pulled to the newest turn when they sent the message
   * themselves — that request wins over wherever they were scrolled to. An
   * assistant reply only pulls the view when the reader is already at the
   * bottom; someone reading history is left where they are.
   *
   * While the reply streams, the newest message keeps its id but grows, so
   * staying pinned to the bottom happens on every update, not just on new
   * messages.
   */
  const previousLatestIdRef = useRef<string | undefined>(undefined);
  const latestMessage = snapshot?.messages[snapshot.messages.length - 1];
  useEffect(() => {
    const previousLatestId = previousLatestIdRef.current;
    previousLatestIdRef.current = latestMessage?.id;

    const el = scrollRef.current;
    if (!el) return;

    const focus = shouldFocusNewContent({
      latestMessage,
      previousLatestId,
      atBottom: stickToBottom,
    });
    if (focus) {
      // The reader just sent this: go to it, even from further up the history.
      el.scrollTop = el.scrollHeight;
      setStickToBottom(true);
      return;
    }
    if (!stickToBottom) return;
    el.scrollTop = el.scrollHeight;
  }, [snapshot?.latestSeq, latestMessage?.id, stickToBottom]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    chatScroll.onScroll();
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const previousTop = previousScrollTopRef.current;
    previousScrollTopRef.current = el.scrollTop;
    setStickToBottom(bottom < 80);
    setDistanceFromBottom(bottom);
    setDistanceFromTop(el.scrollTop);

    // Load earlier messages only when the reader moves up towards the top
    // themselves. Reacting to any position under 200px would also fire during
    // programmatic scrolls — a jump to an older turn, or restoring a session —
    // and growing the window that way pushes the content the reader is
    // looking at thousands of pixels down the page.
    const movingUp = el.scrollTop < previousTop;
    if (movingUp && el.scrollTop < 200 && (hiddenCount > 0 || snapshot?.hasMoreMessages)) {
      loadMore();
    }
  };

  const ensureMessage = useCallback(
    (index: number) => {
      setVisibleCount(Math.max(visibleCount, totalMessages - index));
    },
    [totalMessages, visibleCount],
  );

  useReadingOutline({
    scrollRef,
    messages: snapshot?.messages ?? [],
    onEnsureMessage: ensureMessage,
  });

  if (!snapshot) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        {loadingSessionId ? (
          <LogoLoader label={t('app.restoring')} size={44} />
        ) : (
          <div className="max-w-sm space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-container text-on-primary-container">
              <FileCode2 className="h-6 w-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-title-medium font-medium text-on-surface">
                {t('app.emptyTitle')}
              </h2>
              <p className="text-body-medium leading-relaxed text-on-surface-variant">
                {t('app.emptyDescription')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="m3-touch m3-state-primary min-h-[44px] rounded-full bg-primary px-6 text-label-large font-medium text-on-primary"
            >
              {t('app.emptyAction')}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-3 pt-4 pb-16 @min-[40rem]:px-6"
        data-autohide-scrollbar=""
        lang={locale}
        tabIndex={-1}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-label={t('chat.logLabel')}
      >
        <div className="chat-page space-y-6">
          {(hiddenCount > 0 || snapshot.hasMoreMessages) && (
            <div className="flex justify-center pt-1 pb-2">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingEarlierMessages}
                className="m3-touch-y m3-state-surface inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-outline bg-surface-container-low px-4 text-label-large font-medium text-on-surface disabled:opacity-60"
              >
                <Loader2 className={`h-3.5 w-3.5 ${loadingEarlierMessages ? 'animate-spin' : ''}`} />
                {t('chat.loadMore')}
              </button>
            </div>
          )}

          {snapshot.messages.length === 0 && loadingSessionId === activeSessionId && (
            <div className="flex justify-center py-12">
              <LogoLoader label={t('app.restoring')} size={44} />
            </div>
          )}

          {snapshot.messages.length === 0 && loadingSessionId !== activeSessionId && (
            <div className="mx-auto max-w-md rounded-2xl bg-surface-container p-5 text-center text-body-small leading-relaxed text-on-surface-variant">
              {t('chat.sessionReady', { cwd: snapshot.cwd })} {t('chat.sessionReadyHint')}
            </div>
          )}

          {visibleMessages.map((msg, idx) => {
            const isLast = idx === visibleMessages.length - 1;
            if (msg.role === 'user') {
              return (
                <div
                  key={msg.id}
                  id={`outline-turn-${msg.id}`}
                  data-outline-msg={msg.id}
                  data-outline-role="user"
                  role="article"
                  aria-label={t('chat.turnUser')}
                  className="chat-message-item flex justify-end"
                >
                  <div className="max-w-[88%] space-y-2 rounded-bubble rounded-br-[6px] bg-surface-container px-4 py-3 text-body-large leading-relaxed text-on-surface @min-[40rem]:max-w-[78%]">
                    {msg.files && msg.files.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {msg.files.map((f) => (
                          <span
                            key={f.path}
                            className="inline-flex items-center gap-1 rounded-md bg-surface-container-high px-2 py-0.5 font-mono text-label-small text-on-surface"
                          >
                            @{f.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {msg.images && msg.images.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {msg.images.map((img, i) => (
                          <SafeImage
                            key={i}
                            zoomable
                            src={`data:${img.mimeType};base64,${img.data}`}
                            alt={img.name || 'attachment'}
                            className="max-h-40 rounded-lg border border-outline-variant object-contain"
                          />
                        ))}
                      </div>
                    )}
                    {msg.text && (
                      <div className="whitespace-pre-wrap break-words leading-relaxed">
                        {msg.text}
                      </div>
                    )}
                    <UserMessageActions text={msg.text ?? ''} />
                  </div>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                id={`outline-turn-${msg.id}`}
                data-outline-msg={msg.id}
                data-outline-role="assistant"
                role="article"
                aria-label={t('chat.turnAssistant')}
                className="chat-message-item min-w-0"
              >
                <AssistantMessageView
                  msg={msg}
                  fallbackModelId={sessionModelId}
                  isActiveTurn={
                    isLast &&
                    (snapshot.status === 'running' || snapshot.status === 'awaiting_permission')
                  }
                />
              </div>
            );
          })}

          {snapshot.status === 'error' && snapshot.error && (
            <div className="rounded-2xl bg-error-container p-4 text-body-small text-on-error-container">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="text-title-small font-medium">{t('chat.sessionError')}</div>
                  <div className="break-words opacity-90">{snapshot.error.message}</div>
                  <button
                    type="button"
                    onClick={() => void recoverErroredSession(snapshot.sessionId)}
                    className="m3-touch m3-state-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-error px-4 text-label-large font-medium text-on-error"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t('chat.recoverSession')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* M3 Small Elevated FABs positioned at bottom-right so reply metadata is never obscured */}
      <div className="pointer-events-none absolute right-4 bottom-3 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={() => scrollToTop()}
          inert={distanceFromTop <= 240}
          className={`m3-touch m3-state-surface pointer-events-auto flex h-10 w-10 items-center justify-center rounded-xl bg-surface-container-high text-on-surface-variant shadow-level-2 transition-[opacity,translate,visibility] duration-200 ${
            distanceFromTop > 240
              ? 'visible translate-y-0 opacity-100'
              : 'invisible translate-y-2 opacity-0'
          }`}
          aria-label={t('chat.jumpToOldest')}
          data-tip={t('chat.jumpToOldest')}
        >
          <ChevronUp className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={() => scrollToBottom()}
          inert={distanceFromBottom <= 240}
          className={`m3-touch m3-state-surface pointer-events-auto flex h-10 w-10 items-center justify-center rounded-xl bg-surface-container-high text-on-surface-variant shadow-level-2 transition-[opacity,translate,visibility] duration-200 ${
            distanceFromBottom > 240
              ? 'visible translate-y-0 opacity-100'
              : 'invisible translate-y-2 opacity-0'
          }`}
          aria-label={t('chat.jumpToLatest')}
          data-tip={t('chat.jumpToLatest')}
        >
          <ChevronDown className="h-5 w-5" />
        </button>
      </div>

      {snapshot.pendingPermission && (
        <div className="chat-page">
          <StickyPermissionCard permission={snapshot.pendingPermission} />
        </div>
      )}
    </div>
  );
}
