import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, MessageBlock, PendingPermission } from '@agy-acp/shared';
import {
  AlertCircle,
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
  // The disclosure is uncontrolled: the browser owns the open state and the
  // React state only mirrors it so the chevron can follow. Passing `open`
  // would make React re-assert the old value and undo every click.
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
      <summary className="flex min-h-[24px] w-full cursor-pointer list-none items-center gap-2 text-left text-caption text-ink-2 transition-colors hover:text-ink">
        <span className="kicker shrink-0">{t('chat.thinking')}</span>
        {!expanded && <span className="min-w-0 flex-1 truncate">{t('chat.thinkingInProgress')}</span>}
        {expanded ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-ink-3" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-ink-3" />
        )}
      </summary>
      {expanded && (
        <div className="mt-1 whitespace-pre-wrap text-caption leading-relaxed text-ink-2">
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
      <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
    ) : (
      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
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
      <summary className="flex min-h-[24px] w-full cursor-pointer list-none items-center gap-2 text-left text-caption transition-colors hover:text-ink">
        {statusBadge}
        <span className="kicker shrink-0">{t('chat.toolKicker')}</span>
        <span className="min-w-0 flex-1 truncate text-ink-2">
          {block.title || t('chat.toolCallDefault')}
        </span>
        {summaryHint && (
          <span className="hidden truncate font-mono text-[0.625rem] text-ink-3 @min-[40rem]:inline">
            {summaryHint}
          </span>
        )}
        {expanded ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-ink-3" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-ink-3" />
        )}
      </summary>

      {expanded && (
        <div className="mt-1.5 space-y-2 text-[0.6875rem]">
          {summaryHint && (
            <div className="truncate font-mono text-ink-2">{t('chat.toolTarget', { path: summaryHint })}</div>
          )}
          {block.rawInput !== undefined && (
            <div>
              <div className="mb-1 text-ink-3">{t('chat.toolInput')}</div>
              <ScrollablePre
                label={t('md.codeBlockRegion', { lang: 'json' })}
                className="max-h-40 overflow-auto rounded-lg bg-code-bg p-2 font-mono text-code-ink"
              >
                {typeof block.rawInput === 'string'
                  ? block.rawInput
                  : JSON.stringify(block.rawInput, null, 2)}
              </ScrollablePre>
            </div>
          )}
          {block.rawOutput !== undefined && (
            <div>
              <div className="mb-1 text-ink-3">{t('chat.toolOutput')}</div>
              <ScrollablePre
                label={t('md.codeBlockRegion', { lang: 'json' })}
                className="max-h-48 overflow-auto rounded-lg bg-code-bg p-2 font-mono text-code-ink"
              >
                {typeof block.rawOutput === 'string'
                  ? block.rawOutput
                  : JSON.stringify(block.rawOutput, null, 2)}
              </ScrollablePre>
            </div>
          )}
          {block.content !== undefined && (
            <div>
              <div className="mb-1 text-ink-3">{t('chat.toolContent')}</div>
              <ScrollablePre
                label={t('md.codeBlockRegion', { lang: 'json' })}
                className="max-h-48 overflow-auto rounded-lg bg-code-bg p-2 font-mono text-code-ink"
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
    <div className="my-1.5 rounded-xl border border-warning/30 bg-warning/20 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[36px] w-full items-center justify-between px-3 py-1.5 text-left text-warning"
      >
        <span>{t('chat.unknownEvent', { type: block.rawType })}</span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <ScrollablePre
          label={t('md.codeBlockRegion', { lang: 'json' })}
          className="max-h-40 overflow-auto border-t border-warning/20 p-2 font-mono text-[0.6875rem] text-warning/80"
        >
          {JSON.stringify(block.payload, null, 2)}
        </ScrollablePre>
      )}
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
      className="trace my-3"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="flex min-h-[22px] cursor-pointer list-none items-center gap-1.5 text-left text-caption transition-colors hover:text-ink">
        {expanded ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-ink-3" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-ink-3" />
        )}
        {running ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
        ) : (
          <span className="h-1 w-1 shrink-0 rounded-full bg-ink-3" />
        )}
        <span className="kicker">{label}</span>
      </summary>
      {expanded && (
        <div className="mt-1 space-y-1.5">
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
        className="inline-flex min-h-[26px] items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.6875rem] text-ink-3 transition-colors hover:bg-veil hover:text-ink"
        aria-label={t('chat.copySent')}
        data-tip={t('chat.copySent')}
      >
        {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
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

  // The menu is a native popover: the browser dismisses it on Esc and on a
  // click outside, and keeps it in the top layer so nothing clips it.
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
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="relative inline-flex items-center">
        <button
          type="button"
          onClick={() => copyAs('markdown')}
          className="inline-flex min-h-[28px] items-center gap-1 rounded-l-md px-1.5 py-0.5 text-[0.6875rem] text-ink-3 transition-colors hover:bg-veil hover:text-ink"
          aria-label={t('chat.copyReply')}
          data-tip={t('chat.copyReply')}
        >
          {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? t('common.copied') : t('common.copy')}</span>
        </button>
        <button
          type="button"
          ref={triggerRef}
          onClick={toggleMenu}
          className="inline-flex min-h-[28px] items-center justify-center rounded-r-md px-1 py-0.5 text-ink-3 transition-colors hover:bg-veil hover:text-ink"
          aria-label={t('chat.copyReply')}
          aria-haspopup="true"
          aria-expanded={menuOpen}
        >
          <ChevronDown className="h-3 w-3" />
        </button>
        <div
          ref={menuRef}
          popover="auto"
          className="popover-anchored z-30 min-w-[10.5rem] overflow-hidden rounded-lg border border-line bg-raised py-1 shadow-xl shadow-black/40"
        >
          <button
            type="button"
            onClick={() => copyAs('markdown')}
            className="flex min-h-[34px] w-full items-center px-3 text-left text-[0.6875rem] text-ink-2 hover:bg-veil hover:text-ink"
          >
            {t('chat.copyMarkdown')}
          </button>
          <button
            type="button"
            onClick={() => copyAs('text')}
            className="flex min-h-[34px] w-full items-center px-3 text-left text-[0.6875rem] text-ink-2 hover:bg-veil hover:text-ink"
          >
            {t('chat.copyPlainText')}
          </button>
        </div>
      </div>
      {modelId && (
        <span className="inline-flex min-h-[22px] items-center rounded border border-line bg-surface/60 px-1.5 font-mono text-[0.625rem] text-ink-3">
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
          return <ActivityGroupView key={item.blocks[0]!.id} blocks={item.blocks} isActiveTurn={isActiveTurn} />;
        }
        if (item.kind === 'unknown') {
          return <UnknownEventBlock key={item.block.id} block={item.block} />;
        }
        return (
          <div key={item.block.id}>
            <MarkdownRenderer content={item.block.text} />
            {item.block.id === lastTextId && !isActiveTurn && (
              <div className="mt-1.5">
                <ReplyActions text={replyText} modelId={modelId} />
                {!msg.modelId && modelId && (
                  <div className="mt-1 text-[0.625rem] text-ink-3">{t('chat.modelFallbackHint')}</div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {!isActiveTurn && msg.stopReason === 'cancelled' && (
        <div className="text-[0.625rem] text-ink-3">{t('chat.interrupted')}</div>
      )}
      {isActiveTurn && blocks.length === 0 && (
        <div className="flex items-center gap-2 py-2 text-xs text-ink-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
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

  // A permission request can carry an arbitrarily long payload. Only a bounded
  // excerpt is rendered so the card can never grow past its cap and push the
  // approve/reject buttons off screen.
  const detailExcerpt = useMemo(() => {
    const limit = 1200;
    if (detailText.length <= limit) return detailText;
    return `${detailText.slice(0, limit)}\n…`;
  }, [detailText]);

  return (
    <div className="mx-3 mb-2 shrink-0">
      <div className="glass glass-edge flex max-h-[52dvh] flex-col overflow-hidden rounded-2xl border border-danger/40 shadow-lg shadow-rose-950/25">
        <div className="flex items-start gap-2 px-3.5 pt-3">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 animate-pulse text-danger" />
          <div className="min-w-0 flex-1">
            <div className="line-clamp-2 text-xs leading-snug font-semibold break-words text-danger">
              {t('chat.permissionNeeded', {
                title: permission.toolCall.title || permission.toolCall.kind || t('chat.permissionDefault'),
              })}
            </div>
            <div className="mt-1 flex items-center gap-2">
              {pendingCount > 1 && (
                <span className="rounded-full bg-danger/20 px-1.5 py-0.5 text-[0.625rem] font-medium text-danger">
                  {t('chat.permissionPending', { i: 1, total: pendingCount })}
                </span>
              )}
              {detailText && (
                <span className="truncate text-[0.625rem] text-ink-3">
                  {t('chat.permissionDetailHint')}
                </span>
              )}
            </div>
          </div>
        </div>

        {detailExcerpt && (
          <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pt-2">
            <ScrollablePre
              label={t('md.codeBlockRegion', { lang: 'json' })}
              className="max-h-32 overflow-auto rounded-lg bg-code-bg p-2 font-mono text-[0.6875rem] break-all text-code-ink"
            >
              {detailExcerpt}
            </ScrollablePre>
          </div>
        )}

        <div className="flex shrink-0 gap-2 overflow-x-auto px-3.5 py-2.5">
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
                className={`inline-flex min-h-[44px] max-w-[80%] shrink-0 items-center rounded-xl px-3.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                  isReject
                    ? 'border border-danger/40 bg-danger/15 text-danger hover:bg-danger/25'
                    : isAllow
                      ? 'bg-accent text-on-accent hover:brightness-110'
                      : 'border border-line-strong bg-fill text-ink hover:bg-raised'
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
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const recoverErroredSession = useAppStore((s) => s.recoverErroredSession);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const chatScroll = useAutoHideScrollbar<HTMLDivElement>({ ref: scrollRef });
  const [stickToBottom, setStickToBottom] = useState(true);
  /**
   * How many messages (counting both roles) are rendered. The snapshot can hold
   * thousands of blocks — a long session is megabytes of tool output — and
   * rendering all of it at once is what makes opening a session feel slow.
   * We render the tail and grow it as the user scrolls back.
   */
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_MESSAGES);
  /** Distance from the bottom / top, in px, used to show the jump buttons. */
  const [distanceFromBottom, setDistanceFromBottom] = useState(0);
  const [distanceFromTop, setDistanceFromTop] = useState(0);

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

  // A new session starts from the newest message, so reset the window.
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_MESSAGES);
    setStickToBottom(true);
    setDistanceFromBottom(0);
    setDistanceFromTop(0);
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

  /**
   * Grow the rendered window by another batch of older messages. The user
   * reached the top of what is loaded, so the newly loaded batch goes in
   * above and they keep scrolling up from there.
   */
  const loadMore = useCallback(() => {
    setVisibleCount((count) => count + MESSAGE_PAGE_SIZE);
  }, []);

  useEffect(() => {
    if (!stickToBottom || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [snapshot?.latestSeq, snapshot?.messages.length, stickToBottom]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    // Reveal the scrollbar while the user scrolls; it hides again when the
    // scrolling stops.
    chatScroll.onScroll();
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setStickToBottom(bottom < 80);
    setDistanceFromBottom(bottom);
    setDistanceFromTop(el.scrollTop);
    // Reaching the top of the rendered window pulls in the next batch.
    if (el.scrollTop < 200 && hiddenCount > 0) {
      loadMore();
    }
  };

  /**
   * Renders the window that contains this message, so the outline can reach
   * a turn that has not been rendered yet.
   */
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
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface text-accent">
              <FileCode2 className="h-6 w-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-[0.9375rem] font-medium tracking-tight text-ink">{t('app.emptyTitle')}</h2>
              <p className="text-xs leading-relaxed text-ink-3">{t('app.emptyDescription')}</p>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="min-h-[44px] rounded-lg bg-accent px-5 text-xs font-medium text-on-accent hover:brightness-110"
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
        className="flex-1 overflow-y-auto px-4 below-topbar pb-6 @min-[40rem]:px-6"
        data-autohide-scrollbar=""
        lang={locale}
        tabIndex={-1}
      >
        <div className="chat-page space-y-6">
        {hiddenCount > 0 && (
          <div className="flex justify-center pt-1 pb-2">
            <button
              type="button"
              onClick={loadMore}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-line bg-surface/80 px-3.5 text-xs text-ink-2 transition-colors hover:bg-veil hover:text-ink"
            >
              <Loader2 className="h-3.5 w-3.5" />
              {t('chat.loadMore')}
            </button>
          </div>
        )}

        {snapshot.messages.length === 0 && (
          <div className="mx-auto max-w-md rounded-xl border border-line bg-surface/40 p-5 text-center text-xs leading-relaxed text-ink-3">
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
                className="flex justify-end"
              >
                <div className="max-w-[88%] space-y-2 rounded-2xl rounded-br-md bg-accent/15 px-3.5 py-2.5 text-body leading-relaxed text-ink @min-[40rem]:max-w-[78%]">
                  {msg.files && msg.files.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {msg.files.map((f) => (
                        <span
                          key={f.path}
                          className="inline-flex items-center gap-1 rounded-md border border-card-line bg-canvas/40 px-2 py-0.5 font-mono text-[0.6875rem] text-ink-2"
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
                          src={`data:${img.mimeType};base64,${img.data}`}
                          alt={img.name || 'attachment'}
                          className="max-h-40 rounded-lg border border-card-line object-contain"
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
              className="min-w-0"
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
          <div className="rounded-xl border border-danger/30 bg-danger/20 p-3 text-xs text-danger">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="font-semibold">{t('chat.sessionError')}</div>
                <div className="break-words text-danger/90">{snapshot.error.message}</div>
                <button
                  type="button"
                  onClick={() => void recoverErroredSession(snapshot.sessionId)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-danger px-3 py-1.5 font-medium text-white hover:bg-danger/85"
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

      {/* Jump controls: appear only while the user is away from either end.
          While hidden they are `inert` and `invisible`, so they stay out of the
          tab order and the accessibility tree instead of being tabbable
          ghosts; `visibility` flips at the end of the transition. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center gap-2 px-3">
        <button
          type="button"
          onClick={() => scrollToTop()}
          inert={distanceFromTop <= 240}
          className={`glass glass-edge pointer-events-auto touch-44 flex h-9 w-9 items-center justify-center rounded-full text-ink-2 transition-[opacity,translate,visibility] duration-200 hover:text-ink ${
            distanceFromTop > 240
              ? 'visible translate-y-0 opacity-100'
              : 'invisible translate-y-2 opacity-0'
          }`}
          aria-label={t('chat.jumpToOldest')}
          data-tip={t('chat.jumpToOldest')}
        >
          <ChevronUp className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => scrollToBottom()}
          inert={distanceFromBottom <= 240}
          className={`glass glass-edge pointer-events-auto touch-44 flex h-9 w-9 items-center justify-center rounded-full text-ink-2 transition-[opacity,translate,visibility] duration-200 hover:text-ink ${
            distanceFromBottom > 240
              ? 'visible translate-y-0 opacity-100'
              : 'invisible translate-y-2 opacity-0'
          }`}
          aria-label={t('chat.jumpToLatest')}
          data-tip={t('chat.jumpToLatest')}
        >
          <ChevronDown className="h-4 w-4" />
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
