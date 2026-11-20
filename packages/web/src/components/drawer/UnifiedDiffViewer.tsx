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
      <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-400">
        <FileX className="h-4 w-4 shrink-0 text-slate-500" />
        <span>{t('diff.binary')}</span>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-center text-xs text-slate-500">
        {t('diff.noChanges')}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {truncated && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            {t('diff.truncated', { count: totalLines })}
          </span>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 font-mono text-[11px] leading-5">
        <div className="min-w-max">
          {rows.map((row, idx) => {
            if (row.type === 'meta') {
              return (
                <div
                  key={idx}
                  className="bg-slate-900/80 px-3 py-0.5 text-slate-500 select-text"
                >
                  {row.content}
                </div>
              );
            }
            if (row.type === 'hunk') {
              return (
                <div
                  key={idx}
                  className="border-y border-slate-800/70 bg-sky-950/30 px-3 py-1 text-sky-300"
                >
                  {row.content}
                </div>
              );
            }

            const rowClass =
              row.type === 'add'
                ? 'bg-emerald-950/40 text-emerald-200'
                : row.type === 'del'
                  ? 'bg-rose-950/40 text-rose-200'
                  : 'text-slate-300';
            const prefix = row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' ';
            const prefixColor =
              row.type === 'add'
                ? 'text-emerald-400'
                : row.type === 'del'
                  ? 'text-rose-400'
                  : 'text-slate-600';

            return (
              <div key={idx} className={`flex ${rowClass}`}>
                <span className="w-10 shrink-0 border-r border-slate-800/60 px-1.5 text-right text-slate-500 select-none">
                  {row.oldLine ?? ''}
                </span>
                <span className="w-10 shrink-0 border-r border-slate-800/60 px-1.5 text-right text-slate-500 select-none">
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
