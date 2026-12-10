import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button.tsx';

export function SkeletonRows({ rows = 4, columns = 4 }: { rows?: number; columns?: number }) {
  return (
    <div className="divide-y divide-slate-200 border border-slate-200 rounded-md bg-white" aria-busy="true" aria-label="Loading records">
      {Array.from({ length: rows }).map((_, rowIdx) => (
        <div key={rowIdx} className="grid gap-4 px-4 py-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {Array.from({ length: columns }).map((__, colIdx) => (
            <div key={colIdx} className="h-4 rounded bg-slate-100" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  meta,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  meta?: string;
}) {
  return (
    <div className="border border-slate-200 rounded-md bg-white px-6 py-10 text-center">
      {meta ? (
        <p className="text-xs font-mono text-slate-500 mb-2">{meta}</p>
      ) : null}
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      <p className="mt-2 max-w-xl mx-auto text-sm text-slate-600 leading-relaxed">{description}</p>
      {actionLabel && onAction ? (
        <div className="mt-5 flex justify-center">
          <Button variant="primary" size="sm" onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function ErrorBanner({
  title,
  message,
  onRetry,
  actionSlot,
}: {
  title: string;
  message: string;
  onRetry?: () => void;
  actionSlot?: ReactNode;
}) {
  return (
    <div role="alert" className="border border-red-200 bg-red-50 rounded-md px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 text-red-700 mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold text-red-900">{title}</p>
          <p className="text-xs text-red-800 mt-0.5">{message}</p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {actionSlot}
        {onRetry ? (
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
