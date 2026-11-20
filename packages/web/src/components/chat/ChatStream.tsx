import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, MessageBlock, PendingPermission } from '@agy-acp/shared';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Wrench,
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

function ThinkingBlock({
  text,
  autoCollapse,
}: {
  text: string;
  autoCollapse: boolean;
}) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded !== null ? userExpanded : !autoCollapse;

  return (
    <div className="my-1.5 rounded-lg border border-line bg-surface/50">
      <button
        type="button"
        onClick={() => setUserExpanded(!expanded)}
        className="flex min-h-[34px] w-full items-center justify-between px-2.5 py-1.5 text-left text-xs text-ink-2 transition-colors hover:text-ink"
      >
        <span className="flex items-center gap-1.5 font-medium">
          <Brain className="h-3.5 w-3.5 text-indigo-400" />
          <span>{autoCollapse ? '思考过程' : '思考中…'}</span>
        </span>
        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {expanded && (
        <div className="border-t border-line px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-ink-2">
          {text}
        </div>
      )}
    </div>
  );
}

function ToolCallCard({ block }: { block: Extract<MessageBlock, { type: 'tool_call' }> }) {
  const [expanded, setExpanded] = useState(false);

  const statusBadge =
    block.status === 'completed' ? (
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
    ) : block.status === 'failed' ? (
      <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
    ) : (
      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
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
    <div className="my-1.5 overflow-hidden rounded-lg border border-line bg-surface/50">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex min-h-[38px] w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-white/[0.03]"
      >
        <div className="flex min-w-0 items-center gap-2">
          {statusBadge}
          <Wrench className="h-3.5 w-3.5 shrink-0 text-ink-3" />
          <span className="truncate font-medium text-ink">{block.title}</span>
          {summaryHint && (
            <span className="hidden truncate font-mono text-[11px] text-ink-3 sm:inline">
              {summaryHint}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        )}
      </button>

      {expanded && (
        <div className="space-y-2 border-t border-line bg-canvas/60 p-3 text-[11px]">
          {summaryHint && (
            <div className="truncate font-mono text-ink-2">目标: {summaryHint}</div>
          )}
          {block.rawInput !== undefined && (
            <div>
              <div className="mb-1 text-ink-3">输入参数</div>
              <pre className="max-h-40 overflow-auto rounded-lg bg-canvas/60 p-2 font-mono text-ink-2">
                {typeof block.rawInput === 'string'
                  ? block.rawInput
                  : JSON.stringify(block.rawInput, null, 2)}
              </pre>
            </div>
          )}
          {block.rawOutput !== undefined && (
            <div>
              <div className="mb-1 text-ink-3">输出日志</div>
              <pre className="max-h-48 overflow-auto rounded-lg bg-canvas/60 p-2 font-mono text-ink-2">
                {typeof block.rawOutput === 'string'
                  ? block.rawOutput
                  : JSON.stringify(block.rawOutput, null, 2)}
              </pre>
            </div>
          )}
          {block.content !== undefined && (
            <div>
              <div className="mb-1 text-ink-3">工具内容</div>
              <pre className="max-h-48 overflow-auto rounded-lg bg-canvas/60 p-2 font-mono text-ink-2">
                {typeof block.content === 'string'
                  ? block.content
                  : JSON.stringify(block.content, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function UnknownEventBlock({
  block,
}: {
  block: Extract<MessageBlock, { type: 'unknown_event' }>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="my-1.5 rounded-xl border border-amber-500/30 bg-amber-950/20 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[36px] w-full items-center justify-between px-3 py-1.5 text-left text-amber-300"
      >
        <span>未识别协议事件 ({block.rawType})</span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <pre className="max-h-40 overflow-auto border-t border-amber-500/20 p-2 font-mono text-[11px] text-amber-200/80">
          {JSON.stringify(block.payload, null, 2)}
        </pre>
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
  const [expanded, setExpanded] = useState(false);
  const running = isActivityRunning(blocks);
  const label = describeActivity(blocks);

  return (
    <div className="my-1.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="group flex min-h-[28px] items-center gap-1.5 text-[11px] text-slate-500 transition-colors hover:text-slate-300"
        aria-expanded={expanded}
      >
        {expanded ? (
          <ChevronDown className="h-3 w-3" />
        ) : (
          <ChevronRight className="h-3 w-3" />
        )}
        {running ? (
          <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
        ) : (
          <span className="h-1 w-1 rounded-full bg-slate-600" />
        )}
        <span>{label}</span>
      </button>
      {expanded && (
        <div className="mt-1 space-y-1 border-l border-slate-800 pl-3">
          {blocks.map((block) =>
            block.type === 'thought' ? (
              <ThinkingBlock key={block.id} text={block.text} autoCollapse={!isActiveTurn} />
            ) : (
              <ToolCallCard key={block.id} block={block} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

function AssistantMessageView({
  msg,
  isActiveTurn,
}: {
  msg: ChatMessage;
  isActiveTurn: boolean;
}) {
  const blocks = msg.blocks ?? [];
  const items = useMemo(() => groupMessageBlocks(blocks), [blocks]);

  return (
    <div className="min-w-0 space-y-1">
      {items.map((item) => {
        if (item.kind === 'activity') {
          return <ActivityGroupView key={item.blocks[0]!.id} blocks={item.blocks} isActiveTurn={isActiveTurn} />;
        }
        if (item.kind === 'unknown') {
          return <UnknownEventBlock key={item.block.id} block={item.block} />;
        }
        return <MarkdownRenderer key={item.block.id} content={item.block.text} />;
      })}
      {isActiveTurn && blocks.length === 0 && (
        <div className="flex items-center gap-2 py-2 text-xs text-slate-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
          <span>Agent 正在思考...</span>
        </div>
      )}
    </div>
  );
}

function StickyPermissionCard({ permission }: { permission: PendingPermission }) {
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

  return (
    <div className="mx-3 mb-2 rounded-xl border border-rose-500/40 bg-raised/95 p-3 shadow-lg shadow-rose-950/20 backdrop-blur-md">
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 animate-pulse text-rose-400" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-rose-200">
            需要权限审批：{permission.toolCall.title || permission.toolCall.kind || '工具执行'}
            {pendingCount > 1 && (
              <span className="ml-2 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
                待审批 1/{pendingCount}
              </span>
            )}
          </div>
          {detailText && (
            <pre className="mt-1.5 max-h-24 overflow-auto rounded-lg bg-slate-950 p-2 font-mono text-[11px] text-slate-300">
              {detailText}
            </pre>
          )}
          <div className="mt-2.5 flex flex-wrap gap-2">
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
                  className={`min-h-[40px] rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                    isReject
                      ? 'border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                      : isAllow
                        ? 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                        : 'border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700'
                  }`}
                >
                  {opt.name}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ChatStream() {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const snapshots = useAppStore((s) => s.snapshots);
  const loadingSessionId = useAppStore((s) => s.loadingSessionId);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const recoverErroredSession = useAppStore((s) => s.recoverErroredSession);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [stickToBottom, setStickToBottom] = useState(true);

  const snapshot = activeSessionId ? snapshots[activeSessionId] : undefined;

  useEffect(() => {
    if (!stickToBottom || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [snapshot?.latestSeq, snapshot?.messages.length, stickToBottom]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setStickToBottom(distance < 80);
  };

  if (!snapshot) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        {loadingSessionId ? (
          <div className="flex items-center gap-2 text-sm text-ink-2">
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
            <span>正在恢复会话...</span>
          </div>
        ) : (
          <div className="max-w-sm space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface text-accent">
              <FileCode2 className="h-6 w-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-[15px] font-medium tracking-tight text-ink">Antigravity 移动端遥控台</h2>
              <p className="text-xs leading-relaxed text-ink-3">
                点击下方按钮打开工作区抽屉，添加本地项目目录并新建或恢复任意历史会话。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="min-h-[44px] rounded-lg bg-accent px-5 text-xs font-medium text-canvas hover:brightness-110"
            >
              选择工作区与会话
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 space-y-6 overflow-y-auto px-4 py-6 sm:px-6"
      >
        {snapshot.messages.length === 0 && (
          <div className="mx-auto max-w-md rounded-xl border border-line bg-surface/40 p-5 text-center text-xs leading-relaxed text-ink-3">
            会话已就绪（{snapshot.cwd}）。输入指令，或键入 <code className="text-accent">/</code>{' '}
            调用技能、<code className="text-accent">@</code> 引用工作区文件。
          </div>
        )}

        {snapshot.messages.map((msg, idx) => {
          const isLast = idx === snapshot.messages.length - 1;
          if (msg.role === 'user') {
            return (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[88%] space-y-2 rounded-xl bg-white/[0.055] px-3.5 py-2.5 text-[15px] leading-relaxed text-ink sm:max-w-[75%]">
                  {msg.files && msg.files.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {msg.files.map((f) => (
                        <span
                          key={f.path}
                          className="inline-flex items-center gap-1 rounded-md border border-sky-400/30 bg-slate-950/60 px-2 py-0.5 font-mono text-[11px] text-sky-200"
                        >
                          @{f.name}
                        </span>
                      ))}
                    </div>
                  )}
                  {msg.images && msg.images.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {msg.images.map((img, i) => (
                        <img
                          key={i}
                          src={`data:${img.mimeType};base64,${img.data}`}
                          alt={img.name || 'attachment'}
                          className="max-h-40 rounded-lg border border-slate-700 object-contain"
                        />
                      ))}
                    </div>
                  )}
                  {msg.text && (
                    <div className="whitespace-pre-wrap break-words leading-relaxed">
                      {msg.text}
                    </div>
                  )}
                </div>
              </div>
            );
          }

          return (
            <div key={msg.id} className="min-w-0">
              <AssistantMessageView
                msg={msg}
                isActiveTurn={
                  isLast &&
                  (snapshot.status === 'running' || snapshot.status === 'awaiting_permission')
                }
              />
            </div>
          );
        })}

        {snapshot.status === 'error' && snapshot.error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-200">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="font-semibold">会话运行异常</div>
                <div className="break-words text-rose-300/90">{snapshot.error.message}</div>
                <button
                  type="button"
                  onClick={() => void recoverErroredSession(snapshot.sessionId)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1.5 font-medium text-white hover:bg-rose-400"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  一键恢复会话
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {snapshot.pendingPermission && (
        <StickyPermissionCard permission={snapshot.pendingPermission} />
      )}
    </div>
  );
}
