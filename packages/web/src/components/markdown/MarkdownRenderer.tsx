import React, { useEffect, useId, useRef, useState } from 'react';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { Check, Copy } from 'lucide-react';
import { useT } from '../../i18n';
import { ScrollablePre } from './ScrollablePre';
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
    <div
      className="my-2.5 overflow-x-auto rounded-xl border border-code-line bg-code-bg p-3 [&_svg]:mx-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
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
          a({ href, children }) {
            // A link to a file on this machine drives the directory tree
            // instead of opening a tab the browser cannot show.
            const localTarget = href
              ? parseLocalFileTarget(href, currentOrigin())
              : null;
            if (localTarget) {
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
