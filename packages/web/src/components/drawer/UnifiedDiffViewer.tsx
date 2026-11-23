import { useMemo } from 'react';
import { AlertTriangle, FileX } from 'lucide-react';
import { useT } from '../../i18n';
import { parseUnifiedDiff } from './diffParser';

export interface UnifiedDiffViewerProps {
  diff: string;
  isBinary?: boolean;
  truncated?: boolean;
  totalLines?: number;
}

export function UnifiedDiffViewer({
  diff,
  isBinary = false,
  truncated = false,
  totalLines = 0,
}: UnifiedDiffViewerProps) {
  const t = useT();
  const rows = useMemo(() => parseUnifiedDiff(diff), [diff]);

  if (isBinary) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-line bg-surface/60 p-4 text-xs text-ink-2">
        <FileX className="h-4 w-4 shrink-0 text-ink-3" />
        <span>{t('diff.binary')}</span>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-surface/60 p-4 text-center text-xs text-ink-3">
        {t('diff.noChanges')}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {truncated && (
        <div className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/30 px-3 py-2 text-xs text-warning">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
          <span>
            {t('diff.truncated', { count: totalLines })}
          </span>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-code-line bg-code-bg font-mono text-[0.6875rem] leading-5">
        <div className="min-w-max">
          {rows.map((row, idx) => {
            if (row.type === 'meta') {
              return (
                <div
                  key={idx}
                  className="bg-code-head px-3 py-0.5 text-code-muted select-text"
                >
                  {row.content}
                </div>
              );
            }
            if (row.type === 'hunk') {
              return (
                <div
                  key={idx}
                  className="border-y border-code-line bg-accent/10 px-3 py-1 text-accent"
                >
                  {row.content}
                </div>
              );
            }

            const rowClass =
              row.type === 'add'
                ? 'bg-success/40 text-success'
                : row.type === 'del'
                  ? 'bg-danger/40 text-danger'
                  : 'text-code-ink';
            const prefix = row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' ';
            const prefixColor =
              row.type === 'add'
                ? 'text-success'
                : row.type === 'del'
                  ? 'text-danger'
                  : 'text-ink-3';

            return (
              <div key={idx} className={`flex ${rowClass}`}>
                <span className="w-10 shrink-0 border-r border-code-line px-1.5 text-right text-code-muted select-none">
                  {row.oldLine ?? ''}
                </span>
                <span className="w-10 shrink-0 border-r border-line/60 px-1.5 text-right text-ink-3 select-none">
                  {row.newLine ?? ''}
                </span>
                <span className={`w-5 shrink-0 text-center select-none ${prefixColor}`}>
                  {prefix}
                </span>
                <span className="pr-3 whitespace-pre">{row.content}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
