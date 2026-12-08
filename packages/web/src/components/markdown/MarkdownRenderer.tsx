import React, { useEffect, useId, useRef, useState } from 'react';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import {
  AlertTriangle,
  Check,
  Copy,
  Info,
  Lightbulb,
  Maximize2,
  MessageSquareWarning,
  OctagonAlert,
} from 'lucide-react';
import { useT } from '../../i18n';
import { ScrollablePre } from './ScrollablePre';
import { SafeImage, ZoomLightbox } from '../common/SafeImage';
import { useAppStore } from '../../stores/appStore';
import { parseLocalFileTarget } from '../../lib/localFileLinks';
import { resolveTheme } from '../../theme';

/** The origin of the console itself, used to tell its own links from the web's. */
function currentOrigin(): string {
  return typeof window === 'undefined' ? '' : window.location.origin;
}

/**
 * Keeps the `file:` links the agent writes.
 *
 * react-markdown drops every link whose protocol it does not know, which
 * would leave the console unable to tell a local file from a broken link.
 */
function keepFileLinks(url: string): string {
  if (url.toLowerCase().startsWith('file:')) return url;
  return defaultUrlTransform(url);
}

const RASTER_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;

/** Checks whether a file path targets a supported raster image extension. */
function isRasterImagePath(target: string): boolean {
  const clean = target.split(/[?#]/, 1)[0] ?? '';
  return RASTER_IMAGE_EXT_RE.test(clean);
}

/** Maps remote/safe-data/local image sources to a browser-loadable URL. */
function resolveMarkdownImageSrc(src: string, activeSessionId: string | null): string | null {
  const isRemote = src.startsWith('https://') || src.startsWith('http://');
  const isSafeData = src.startsWith('data:image/') && !src.startsWith('data:image/svg+xml');
  if (isRemote || isSafeData) return src;
  if (activeSessionId && !src.startsWith('data:')) {
    return `/api/sessions/${encodeURIComponent(activeSessionId)}/asset?path=${encodeURIComponent(src)}`;
  }
  return null;
}

type GithubAlertKind = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION';

const GITHUB_ALERTS: Record<
  GithubAlertKind,
  {
    label: string;
    containerClass: string;
    titleClass: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  NOTE: {
    label: 'Note',
    containerClass: 'border-sky-500/80 bg-sky-500/10',
    titleClass: 'text-sky-600 dark:text-sky-400',
    Icon: Info,
  },
  TIP: {
    label: 'Tip',
    containerClass: 'border-success bg-success/10',
    titleClass: 'text-success',
    Icon: Lightbulb,
  },
  IMPORTANT: {
    label: 'Important',
    containerClass: 'border-violet-500/80 bg-violet-500/10',
    titleClass: 'text-violet-600 dark:text-violet-400',
    Icon: MessageSquareWarning,
  },
  WARNING: {
    label: 'Warning',
    containerClass: 'border-warning bg-warning/10',
    titleClass: 'text-warning',
    Icon: AlertTriangle,
  },
  CAUTION: {
    label: 'Caution',
    containerClass: 'border-error bg-error/10',
    titleClass: 'text-error',
    Icon: OctagonAlert,
  },
};

const ALERT_MARKER_RE = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\r?\n|$|\s+)/i;

function parseGithubAlert(children: React.ReactNode): {
  kind: GithubAlertKind;
  body: React.ReactNode[];
} | null {
  const nodes = React.Children.toArray(children);
  const firstIdx = nodes.findIndex((n) => typeof n !== 'string' || n.trim() !== '');
  if (firstIdx === -1) return null;

  const first = nodes[firstIdx];
  if (!React.isValidElement<{ children?: React.ReactNode }>(first)) return null;

  const pChildren = React.Children.toArray(first.props.children);
  if (pChildren.length === 0 || typeof pChildren[0] !== 'string') return null;

  const match = ALERT_MARKER_RE.exec(pChildren[0]);
  if (!match) return null;

  const rawKind = match[1]?.toUpperCase();
  if (!rawKind) return null;
  const kind = rawKind as GithubAlertKind;
  const remainder = pChildren[0].slice(match[0].length);
  const nextPChildren = remainder
    ? [remainder, ...pChildren.slice(1)]
    : pChildren.slice(1);
  // Drop leading <br /> if the marker was followed by a soft/hard line break.
  if (
    nextPChildren.length > 0 &&
    React.isValidElement(nextPChildren[0]) &&
    nextPChildren[0].type === 'br'
  ) {
    nextPChildren.shift();
  }

  const nextNodes = [...nodes];
  if (nextPChildren.length > 0) {
    nextNodes[firstIdx] = React.cloneElement(first, undefined, ...nextPChildren);
  } else {
    nextNodes.splice(firstIdx, 1);
  }

  return { kind, body: nextNodes };
}

let mermaidTheme: 'dark' | 'light' | null = null;
let mermaidRenderSeq = 0;

/** Mermaid is re-initialised whenever the theme flips so diagrams match the UI. */
async function getMermaid(theme: 'dark' | 'light'): Promise<typeof import('mermaid').default> {
  const mod = await import('mermaid');
  const m = mod.default;
  if (mermaidTheme !== theme) {
    m.initialize({
      startOnLoad: false,
      theme: theme === 'light' ? 'default' : 'dark',
      securityLevel: 'strict',
      suppressErrorRendering: true,
      fontFamily: "'Roboto', 'Noto Sans', 'Noto Sans SC', system-ui, sans-serif",
    });
    mermaidTheme = theme;
  }
  return m;
}

class MermaidErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function MermaidDiagram({ chart }: { chart: string }) {
  const t = useT();
  const themeMode = useAppStore((s) => s.theme);
  const theme = resolveTheme(themeMode);
  const reactId = useId().replace(/:/g, '');
  const seqRef = useRef(0);
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setSvg(null);
    const renderId = `mmd-${reactId}-${++mermaidRenderSeq}-${++seqRef.current}`;
    getMermaid(theme)
      .then((m) => m.render(renderId, chart))
      .then(({ svg: rendered }) => {
        if (!cancelled) setSvg(rendered);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [chart, reactId, theme]);

  if (failed) {
    return (
      <div className="my-2.5 rounded-xl border border-warning/40 bg-warning-container/40 p-3 text-body-small">
        <div className="mb-1.5 font-medium text-warning">{t('md.mermaidFailed')}</div>
        <ScrollablePre
          label={t('md.codeBlockRegion', { lang: 'mermaid' })}
          className="overflow-x-auto font-mono text-code-ink"
        >
          {chart}
        </ScrollablePre>
      </div>
    );
  }

  if (!svg) {
    return (
      <div className="my-2.5 rounded-xl border border-code-line bg-code-bg p-3 text-body-small text-code-muted">
        {t('md.rendering')}
      </div>
    );
  }

  return (
    <>
      <div className="group relative my-2.5 overflow-x-auto rounded-xl border border-code-line bg-code-bg p-3">
        <button
          type="button"
          aria-label="Zoom diagram"
          onClick={() => setLightboxOpen(true)}
          className="absolute top-2 right-2 z-10 rounded-lg border border-code-line bg-code-head/90 p-1.5 text-code-muted opacity-80 transition hover:text-code-ink sm:opacity-0 sm:group-hover:opacity-100"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <div
          onClick={() => setLightboxOpen(true)}
          dangerouslySetInnerHTML={{ __html: svg }}
          className="cursor-zoom-in [&_svg]:mx-auto [&_svg]:max-w-full"
        />
      </div>
      {lightboxOpen && (
        <ZoomLightbox
          title="Mermaid"
          svgHtml={svg}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
}

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function CodeBlockWithCopy({
  language,
  codeText,
  children,
}: {
  language?: string;
  codeText: string;
  children: React.ReactNode;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(codeText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = codeText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-code-line bg-code-bg">
      <div className="flex items-center justify-between border-b border-code-line bg-code-head px-3.5 py-1.5 text-label-medium text-code-muted">
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="m3-touch-y m3-state-surface inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 py-0.5 text-label-medium text-code-ink"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? t('md.copied') : t('md.copy')}</span>
        </button>
      </div>
      <div className="overflow-hidden p-3.5 text-body-small leading-relaxed">
        <ScrollablePre
          label={t('md.codeBlockRegion', { lang: language || 'code' })}
          className="overflow-x-auto font-mono"
        >
          {children}
        </ScrollablePre>
      </div>
    </div>
  );
}

export interface MarkdownRendererProps {
  content: string;
  className?: string;
}

export const MarkdownRenderer = React.memo(function MarkdownRenderer({
  content,
  className = '',
}: MarkdownRendererProps) {
  const t = useT();
  const navigateToLocalFile = useAppStore((s) => s.navigateToLocalFile);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  return (
    <div className={`markdown-body min-w-0 break-words leading-relaxed text-on-surface ${className}`}>
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeHighlight, rehypeKatex]}
        urlTransform={keepFileLinks}
        components={{
          pre({ children }) {
            return <>{children}</>;
          },
          code({ className: codeClass, children, node: _node, ...rest }) {
            const match = /language-([^\s]+)/.exec(codeClass || '');
            const lang = match?.[1];
            const rawText = extractText(children).replace(/\n$/, '');
            const isBlock = Boolean(lang) || rawText.includes('\n');

            if (!isBlock) {
              return (
                <code
                  className="rounded-[4px] bg-surface-container px-1.5 py-0.5 font-mono text-[0.875em] text-inline-code-ink"
                  {...rest}
                >
                  {children}
                </code>
              );
            }

            if (lang === 'mermaid') {
              return (
                <MermaidErrorBoundary
                  key={rawText}
                  fallback={
                    <div className="code-block">
                      <ScrollablePre
                        label={t('md.codeBlockRegion', { lang: 'mermaid' })}
                        className="my-2.5 overflow-x-auto rounded-xl border border-code-line bg-code-bg p-3.5 text-body-small text-code-ink"
                      >
                        {rawText}
                      </ScrollablePre>
                    </div>
                  }
                >
                  <MermaidDiagram chart={rawText} />
                </MermaidErrorBoundary>
              );
            }

            return (
              <div className="code-block">
                <CodeBlockWithCopy language={lang} codeText={rawText}>
                  <code className={codeClass} {...rest}>
                    {children}
                  </code>
                </CodeBlockWithCopy>
              </div>
            );
          },
          table({ children }) {
            return (
              <div className="my-2.5 max-w-full overflow-x-auto rounded-xl border border-outline-variant">
                <table className="text-body-small">{children}</table>
              </div>
            );
          },
          img({ src, alt }) {
            if (!src) return null;
            const resolvedSrc = resolveMarkdownImageSrc(src, activeSessionId);
            if (!resolvedSrc) return null;
            return (
              <SafeImage
                lazy
                zoomable
                src={resolvedSrc}
                alt={alt || 'image'}
                className="my-2 max-h-96 max-w-full rounded-xl border border-outline-variant object-contain"
              />
            );
          },
          a({ href, children }) {
            // A link to a file on this machine drives the directory tree
            // instead of opening a tab the browser cannot show.
            const localTarget = href
              ? parseLocalFileTarget(href, currentOrigin())
              : null;
            if (localTarget) {
              if (isRasterImagePath(localTarget.path)) {
                const resolvedAssetSrc = resolveMarkdownImageSrc(localTarget.path, activeSessionId);
                if (resolvedAssetSrc) {
                  const fallbackName = localTarget.path.split(/[\\/]/).pop() || 'image';
                  const altText = extractText(children).trim() || fallbackName;
                  return (
                    <SafeImage
                      lazy
                      zoomable
                      src={resolvedAssetSrc}
                      alt={altText}
                      className="my-2 block max-h-96 max-w-full rounded-xl border border-outline-variant object-contain"
                    />
                  );
                }
              }
              return (
                <a
                  href={href}
                  onClick={(event) => {
                    event.preventDefault();
                    navigateToLocalFile(localTarget);
                  }}
                  className="text-primary underline decoration-primary/45 underline-offset-2 hover:opacity-80"
                >
                  {children}
                </a>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline decoration-primary/45 underline-offset-2 hover:opacity-80"
              >
                {children}
              </a>
            );
          },
          ul({ children }) {
            return <ul className="my-1.5 list-disc space-y-1 pl-5">{children}</ul>;
          },
          ol({ children }) {
            return <ol className="my-1.5 list-decimal space-y-1 pl-5">{children}</ol>;
          },
          blockquote({ children }) {
            const alert = parseGithubAlert(children);
            if (alert) {
              const cfg = GITHUB_ALERTS[alert.kind];
              const Icon = cfg.Icon;
              return (
                <div
                  role="note"
                  className={`my-2.5 rounded-r-xl border-l-[3px] px-3.5 py-2.5 ${cfg.containerClass}`}
                >
                  <div className={`mb-1 flex items-center gap-1.5 text-label-large font-semibold ${cfg.titleClass}`}>
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{cfg.label}</span>
                  </div>
                  <div className="text-on-surface [&>p:first-child]:mt-0 [&>p:last-child]:mb-0">
                    {alert.body}
                  </div>
                </div>
              );
            }
            return (
              <blockquote className="my-2 border-l-[3px] border-primary/60 pl-3.5 text-on-surface-variant">
                {children}
              </blockquote>
            );
          },
          p({ children }) {
            return <p className="my-1.5 last:mb-0">{children}</p>;
          },
          h1({ children }) {
            return <h1 className="mt-4 mb-1.5 font-semibold text-on-surface">{children}</h1>;
          },
          h2({ children }) {
            return <h2 className="mt-3.5 mb-1.5 font-semibold text-on-surface">{children}</h2>;
          },
          h3({ children }) {
            return <h3 className="mt-3 mb-1 font-semibold text-on-surface">{children}</h3>;
          },
        }}
      >
        {content}
      </Markdown>
    </div>
  );
});
