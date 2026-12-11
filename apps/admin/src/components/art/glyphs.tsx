import type { PrinterResponse } from '@selfprint/api-contract';
import type { ColorMode } from '@selfprint/domain';
import type { Tone } from '@/lib/tone';
import { cn } from '@/lib/utils';

/**
 * Small drawings of the shop's own things: the printer and the PC with the connector, each with its status light.
 * Decorative (aria-hidden): the text beside them always says the same. Colours are fixed paper-and-ink greys, so
 * they read the same on any page.
 */

/** The light on a drawn device, by tone: green, amber, red or off. */
export const LED_COLOR: Record<Tone, string> = { ok: '#2bd47d', warn: '#f2b544', bad: '#f0444b', idle: '#8995a1' };

/**
 * The PrintGlider paper plane, the only drawing of the logo, in a 24-unit box: BrandMark shows it beside the name, and
 * the order's journey (OrderFlow) inside its own drawing. Alone, with nothing around it (D-154), and in brand tokens
 * rather than fixed colours, so it reads the same on the dark menu and on white.
 */
export function BrandPlane() {
  return (
    <>
      <path d="M2.5 11.2 21 3.5l-6.6 17-3.1-7.4z" className="fill-sidebar-primary" />
      <path d="M11.3 13.1 21 3.5" className="stroke-sidebar-primary-foreground" strokeWidth="1.4" fill="none" />
    </>
  );
}

/** The PrintGlider mark beside its name, in the menu and the sign-in. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={cn('size-7 shrink-0', className)}>
      <BrandPlane />
    </svg>
  );
}

/** Which drawing a printer gets: an office multifunction, or a desktop laser for any other brand. */
export type PrinterShape = 'mfp' | 'desktop';

/** Kyocera and Konica Minolta sell office multifunctions; any other brand is drawn as a desktop laser. */
export function printerShape(vendor: PrinterResponse['vendor']): PrinterShape {
  return vendor === 'OTHER' ? 'desktop' : 'mfp';
}

/**
 * A device's light (D-157). Where the page shows the device as it is right now (`live`), a working light beats: a
 * ring of its colour grows and fades, as the dot of a live connection did. Tables keep it still, so a long list
 * doesn't flicker; with reduced motion the ring doesn't move and hides under the light.
 */
function Led({ cx, cy, color, beat }: { cx: number; cy: number; color: string; beat: boolean }) {
  return (
    <>
      {beat ? <circle cx={cx} cy={cy} r="1.7" fill={color} className="animate-led origin-center transform-fill" /> : null}
      <circle cx={cx} cy={cy} r="1.7" fill={color} />
    </>
  );
}

export function PrinterGlyph({
  tone,
  shape = 'mfp',
  size = 40,
  ghost = false,
  live = false,
}: {
  tone: Tone;
  shape?: PrinterShape;
  size?: number;
  ghost?: boolean;
  /** Shown as it is right now: a working light beats. */
  live?: boolean;
}) {
  const led = ghost ? '#c9d2da' : LED_COLOR[tone];
  const beat = live && !ghost && tone === 'ok';
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className={cn('shrink-0', ghost && 'opacity-55')}>
      <ellipse cx="24" cy="44.5" rx="19" ry="2.4" fill="#0b1723" opacity=".08" />
      {shape === 'mfp' ? (
        <>
          <path d="M8 17h32a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V20a3 3 0 0 1 3-3z" fill="#dce3e8" />
          <path d="M8 17h32a3 3 0 0 1 3 3v2.5H5V20a3 3 0 0 1 3-3z" fill="#eef2f5" />
          <path d="M10 9.5h28a2 2 0 0 1 2 2V17H8v-5.5a2 2 0 0 1 2-2z" fill="#b9c4cd" />
          <rect x="11" y="23.5" width="26" height="2.5" rx="1.25" fill="#3b4754" />
          <path d="M14 26h20v5.5H14z" fill="#ffffff" />
          <rect x="10" y="35" width="15" height="2.6" rx="1" fill="#b9c4cd" />
          <rect x="29" y="33" width="9" height="5" rx="1" fill="#0d2339" />
          <rect x="30.5" y="34.5" width="6" height="2" rx=".5" fill="#16bbbc" />
          <Led cx={40} cy={39} color={led} beat={beat} />
        </>
      ) : (
        <>
          <path d="M7 21h34a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V24a3 3 0 0 1 3-3z" fill="#dce3e8" />
          <path d="M10 14.5h28l5 6.5H5z" fill="#eef2f5" />
          <path d="M15 9.5h18v7H15z" fill="#ffffff" />
          <path d="M13.5 16h21l2.5 3.5h-26z" fill="#9aa6b2" />
          <rect x="9" y="33.5" width="30" height="2" rx="1" fill="#b9c4cd" />
          <Led cx={38} cy={27} color={led} beat={beat} />
        </>
      )}
    </svg>
  );
}

/** The shop PC that runs the connector, with its light and cable. */
export function ConnectorGlyph({
  tone,
  size = 40,
  live = false,
}: {
  tone: Tone;
  size?: number;
  /** Connected right now, where the page shows it live: its light beats. */
  live?: boolean;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className="shrink-0">
      <ellipse cx="24" cy="42.5" rx="17" ry="2.4" fill="#0b1723" opacity=".08" />
      <path d="M10 18h28a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V22a4 4 0 0 1 4-4z" fill="#2b3540" />
      <path d="M10 18h28a4 4 0 0 1 4 4v1.5H6V22a4 4 0 0 1 4-4z" fill="#4c5965" />
      <rect x="11" y="29" width="5" height="2.4" rx="1" fill="#55626f" />
      <rect x="18" y="29" width="5" height="2.4" rx="1" fill="#55626f" />
      <path d="M27 27.5h10M27 30.5h10M27 33.5h10" stroke="#3e4a56" strokeWidth="1.2" />
      <Led cx={13} cy={35} color={LED_COLOR[tone]} beat={live && tone === 'ok'} />
      <path d="M42 30c3 0 4 2 4 5v4" stroke="#8995a1" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Ink beside a price: one black dot for black and white, three overlapping C, M and Y dots for color. */
export function InkMark({ mode }: { mode: ColorMode }) {
  if (mode === 'BW') return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full bg-[#0b1723]" />;
  return (
    <span aria-hidden className="inline-flex shrink-0">
      {['#00aeef', '#ec008c', '#ffd400'].map((color, i) => (
        <i key={color} className={cn('inline-block size-2 rounded-full mix-blend-multiply', i > 0 && '-ml-0.5')} style={{ background: color }} />
      ))}
    </span>
  );
}
