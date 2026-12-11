import {
  BanIcon,
  CheckIcon,
  DoorOpenIcon,
  DropletIcon,
  FileIcon,
  HashIcon,
  HourglassIcon,
  InboxIcon,
  MinusIcon,
  PauseIcon,
  PlugIcon,
  PowerOffIcon,
  QuestionMarkIcon,
  TagIcon,
  TimerOffIcon,
  TriangleAlertIcon,
  UnlinkIcon,
  UnplugIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { Glyph } from '@/lib/glyph';
import type { Tone } from '@/lib/tone';
import { cn } from '@/lib/utils';

/**
 * Every state's glyph, defined once (D-157); the design canvas's "Status and icons" board shows the same set. A state
 * a button causes takes that button's icon: Unlink gives Not linked, Revoke gives Revoked, the prices give Needs
 * prices. What the printer reports takes the glyph of its part: paper, toner and ink, doors, trays.
 */
const GLYPH_ICON: Record<Glyph, LucideIcon> = {
  ready: CheckIcon,
  'needs-prices': TagIcon,
  'not-linked': UnlinkIcon,
  problem: TriangleAlertIcon,
  off: PowerOffIcon,
  online: PlugIcon,
  expired: TimerOffIcon,
  revoked: BanIcon,
  // A dash, as in a table cell with nothing in it.
  none: MinusIcon,
  offline: UnplugIcon,
  waiting: HourglassIcon,
  paper: FileIcon,
  toner: DropletIcon,
  door: DoorOpenIcon,
  tray: InboxIcon,
  paused: PauseIcon,
  stopped: XIcon,
  'unknown-code': HashIcon,
  unreadable: QuestionMarkIcon,
};

/** A glyph takes its tone's text colour, each 4.5:1 or more on white, so it reads as well as the word beside it. */
const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-success',
  warn: 'text-warning-foreground',
  bad: 'text-destructive',
  idle: 'text-muted-foreground',
};

/**
 * A state's glyph in its tone's colour, bare: nothing drawn behind it. Decorative: the word beside it always says the
 * same, so colour and picture are never the only signal (lib/tone.ts).
 */
export function StatusIcon({ glyph, tone, className }: { glyph: Glyph; tone: Tone; className?: string }) {
  const Icon = GLYPH_ICON[glyph];
  return <Icon aria-hidden className={cn('size-4 shrink-0', TONE_TEXT[tone], className)} />;
}

/** A printer's or a connector's state: its glyph, the word in bold and, under it, one line that says why or what next. */
export function StatusText({
  tone,
  glyph,
  label,
  detail,
  detailIsWarning = false,
}: {
  tone: Tone;
  glyph: Glyph;
  label: ReactNode;
  detail?: ReactNode;
  /** The detail is a warning (paper low, toner low): amber text instead of grey. */
  detailIsWarning?: boolean;
}) {
  return (
    <span className="flex items-start gap-2">
      <StatusIcon glyph={glyph} tone={tone} className="mt-0.5" />
      <span className="grid min-w-0">
        <span className="font-semibold">{label}</span>
        {detail ? <span className={cn('text-[13px]', detailIsWarning ? 'text-warning-foreground' : 'text-muted-foreground')}>{detail}</span> : null}
      </span>
    </span>
  );
}
