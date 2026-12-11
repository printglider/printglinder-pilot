import type { Tone } from '@/lib/tone';
import { cn } from '@/lib/utils';

/**
 * The dot of a record's state: an order, a payment, a print attempt, the shop, a search. They move through steps, with
 * nothing to fix at a device, so a dot and the word are enough. A printer's or a connector's state takes its glyph
 * instead (status-icon.tsx, D-157). Colour is never the only signal of a tone (lib/tone.ts): a label always goes
 * beside the dot.
 */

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
