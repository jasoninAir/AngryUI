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
      <div className="flex items-center gap-2 rounded-2xl bg-surface-container p-4 text-body-small text-on-surface-variant">
        <FileX className="h-4 w-4 shrink-0" />
        <span>{t('diff.binary')}</span>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-2xl bg-surface-container p-4 text-center text-body-small text-on-surface-variant">
        {t('diff.noChanges')}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {truncated && (
        <div className="flex items-center gap-2 rounded-2xl bg-warning-container px-3.5 py-2.5 text-body-small text-on-warning-container">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{t('diff.truncated', { count: totalLines })}</span>
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-code-line bg-code-bg font-mono text-body-small leading-5">
        <div className="min-w-max">
          {rows.map((row, idx) => {
            if (row.type === 'meta') {
              return (
                <div
                  key={idx}
                  className="bg-code-head px-3 py-1 text-code-muted select-text"
                >
                  {row.content}
                </div>
              );
            }
            if (row.type === 'hunk') {
              return (
                <div
                  key={idx}
                  className="border-y border-code-line bg-primary-container/50 px-3 py-1 text-on-primary-container"
                >
                  {row.content}
                </div>
              );
            }

            const rowClass =
              row.type === 'add'
                ? 'bg-success-container/60 text-on-success-container'
                : row.type === 'del'
                  ? 'bg-error-container/60 text-on-error-container'
                  : 'text-code-ink';
            const prefix = row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' ';
            const prefixColor =
              row.type === 'add'
                ? 'text-success'
                : row.type === 'del'
                  ? 'text-error'
                  : 'text-code-muted';

            return (
              <div key={idx} className={`flex ${rowClass}`}>
                <span className="w-10 shrink-0 border-r border-code-line px-1.5 text-right text-code-muted select-none">
                  {row.oldLine ?? ''}
                </span>
                <span className="w-10 shrink-0 border-r border-code-line px-1.5 text-right text-code-muted select-none">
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
