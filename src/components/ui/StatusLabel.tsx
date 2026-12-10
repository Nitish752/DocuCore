import { AlertCircle, CheckCircle2, Clock, MinusCircle } from 'lucide-react';

export type SemanticTone = 'success' | 'warning' | 'error' | 'neutral';

const TONE_TEXT: Record<SemanticTone, string> = {
  success: 'text-green-700',
  warning: 'text-amber-700',
  error: 'text-red-700',
  neutral: 'text-slate-600',
};

export function StatusLabel({
  tone,
  label,
}: {
  tone: SemanticTone;
  label: string;
}) {
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning'
        ? Clock
        : tone === 'error'
          ? AlertCircle
          : MinusCircle;

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${TONE_TEXT[tone]}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
