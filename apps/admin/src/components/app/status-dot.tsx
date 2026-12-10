import type { ReactNode } from 'react';
import type { Tone } from '@/lib/tone';
import { cn } from '@/lib/utils';

/** Colour is never the only signal of a tone (lib/tone.ts): a label always goes beside the dot. */

const DOT: Record<Tone, string> = {
  ok: 'bg-success',
  warn: 'bg-warning',
  bad: 'bg-destructive',
  idle: 'bg-background shadow-[inset_0_0_0_2px_var(--idle)]',
};

/** A small status light. `live` makes a working one pulse: something connected right now. */
export function StatusDot({ tone, live = false, className }: { tone: Tone; live?: boolean; className?: string }) {
  return <span aria-hidden className={cn('inline-block size-2 shrink-0 rounded-full', DOT[tone], live && tone === 'ok' && 'animate-live', className)} />;
}

/** A dot, a bold label and, under it, one line that says why or what to do next. */
export function StatusText({
  tone,
  live,
  label,
  detail,
  detailIsWarning = false,
}: {
  tone: Tone;
  live?: boolean;
  label: ReactNode;
  detail?: ReactNode;
  /** The detail is a warning (paper low, toner low): amber text instead of grey. */
  detailIsWarning?: boolean;
}) {
  return (
    <span className="flex items-start gap-2.5">
      <StatusDot tone={tone} live={live ?? false} className="mt-[7px]" />
      <span className="grid min-w-0">
        <span className="font-semibold">{label}</span>
        {detail ? <span className={cn('text-[13px]', detailIsWarning ? 'text-warning-foreground' : 'text-muted-foreground')}>{detail}</span> : null}
      </span>
    </span>
  );
}
