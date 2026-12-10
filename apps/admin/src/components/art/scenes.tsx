'use client';

import { FileTextIcon } from 'lucide-react';
import { useId } from 'react';
import type { Tone } from '@/lib/tone';
import { cn } from '@/lib/utils';
import { ConnectorGlyph, LED_COLOR, PrinterGlyph } from './glyphs';

/**
 * Bigger drawings for empty states and dialogs. Decorative: each one sits beside text that says the same, so they
 * are hidden from screen readers unless they carry a label. Motion stops with prefers-reduced-motion (globals.css).
 */

/** "Nothing needs you": a green tick that draws itself. */
export function EmptyCheck() {
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden className="shrink-0">
      <circle cx="32" cy="32" r="28" fill="#e3f4ea" />
      <path
        className="animate-draw [stroke-dasharray:40]"
        d="M20 33l8 8 16-17"
        stroke="#14874e"
        strokeWidth="4"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A printer feeding sheets into an empty tray: the history page while there is no order list yet. */
export function HistoryTray() {
  const clip = useId();
  return (
    <svg width="240" height="190" viewBox="0 0 220 176" aria-hidden className="max-w-full shrink-0">
      <defs>
        <clipPath id={clip}>
          <rect x="40" y="79" width="140" height="49" />
        </clipPath>
      </defs>
      <ellipse cx="110" cy="166" rx="92" ry="7" fill="#0b1723" opacity=".07" />
      <path d="M40 22h140a8 8 0 0 1 8 8v22H32V30a8 8 0 0 1 8-8z" fill="#b9c4cd" />
      <path d="M30 52h160a10 10 0 0 1 10 10v84a10 10 0 0 1-10 10H30a10 10 0 0 1-10-10V62a10 10 0 0 1 10-10z" fill="#dce3e8" />
      <path d="M30 52h160a10 10 0 0 1 10 10v6H20v-6a10 10 0 0 1 10-10z" fill="#eef2f5" />
      <rect x="44" y="76" width="132" height="6" rx="3" fill="#3b4754" />
      <path d="M36 128h148l-8 14H44z" fill="#c9d2da" />
      <rect x="64" y="122" width="92" height="6" fill="#ffffff" stroke="#d8dfe4" />
      <g clipPath={`url(#${clip})`}>
        <g className="animate-tray">
          <rect x="64" y="80" width="92" height="42" fill="#ffffff" stroke="#d8dfe4" />
          <path d="M74 90h44M74 97h56M74 104h34" stroke="#c9d2da" strokeWidth="3" strokeLinecap="round" />
          <circle cx="139" cy="111" r="4" fill="#00aeef" />
          <circle cx="145" cy="111" r="4" fill="#ec008c" opacity=".85" />
          <circle cx="151" cy="111" r="4" fill="#ffd400" opacity=".85" />
        </g>
      </g>
      <rect x="150" y="94" width="34" height="20" rx="4" fill="#0d2339" />
      <rect x="155" y="99" width="24" height="6" rx="2" fill="#16bbbc" />
      <circle className="animate-blink" cx="184" cy="146" r="3.5" fill="#16bbbc" />
    </svg>
  );
}

/** Where the test page is: still inside, coming out, or in the tray. */
export type FeedStage = 'idle' | 'printing' | 'done';

/** The printer in the test page dialog: the sheet feeds out while it prints, with color patches or a gray scale. */
export function TestPrinter({ stage, color, tone, label }: { stage: FeedStage; color: boolean; tone: Tone; label: string }) {
  const clip = useId();
  return (
    <svg width="240" height="200" viewBox="0 0 240 200" role="img" aria-label={label} className="max-w-full">
      <defs>
        <clipPath id={clip}>
          <rect x="30" y="84" width="180" height="116" />
        </clipPath>
      </defs>
      <ellipse cx="120" cy="191" rx="100" ry="7" fill="#0b1723" opacity=".08" />
      <path d="M36 34h168a8 8 0 0 1 8 8v26H28V42a8 8 0 0 1 8-8z" fill="#b9c4cd" />
      <path d="M30 64h180a10 10 0 0 1 10 10v98a10 10 0 0 1-10 10H30a10 10 0 0 1-10-10V74a10 10 0 0 1 10-10z" fill="#dce3e8" />
      <path d="M30 64h180a10 10 0 0 1 10 10v6H20v-6a10 10 0 0 1 10-10z" fill="#eef2f5" />
      <rect x="44" y="80" width="152" height="6" rx="3" fill="#3b4754" />
      <rect x="36" y="164" width="88" height="10" rx="4" fill="#b9c4cd" />
      <rect x="164" y="138" width="40" height="24" rx="4" fill="#0d2339" />
      <rect x="169" y="144" width="30" height="7" rx="2" fill="#16bbbc" />
      <circle cx="200" cy="172" r="4" fill={LED_COLOR[tone]} />
      <g clipPath={`url(#${clip})`}>
        <g className={cn(stage === 'idle' && '-translate-y-[90px]', stage === 'printing' && 'animate-feed')}>
          <rect x="56" y="84" width="100" height="96" fill="#ffffff" stroke="#d8dfe4" />
          <path d="M68 96h60M68 104h72M68 112h46" stroke="#c9d2da" strokeWidth="3" strokeLinecap="round" />
          {color ? (
            <g>
              <circle cx="74" cy="130" r="6" fill="#00aeef" />
              <circle cx="88" cy="130" r="6" fill="#ec008c" />
              <circle cx="102" cy="130" r="6" fill="#ffd400" />
            </g>
          ) : (
            <g>
              <rect x="68" y="124" width="10" height="12" fill="#0b1723" />
              <rect x="80" y="124" width="10" height="12" fill="#576574" />
              <rect x="92" y="124" width="10" height="12" fill="#9aa6b2" />
            </g>
          )}
        </g>
      </g>
    </svg>
  );
}

/** What a customer sees after scanning a QR code, with the shop's name: the company profile's preview. */
export function CustomerPhone({ shopName, place }: { shopName: string; place: string }) {
  return (
    <div role="img" aria-label={`A phone showing ${shopName}, as customers see it`} className="bg-sidebar relative h-[430px] w-[236px] rounded-[34px] p-3 shadow-[0_18px_40px_rgb(11_23_35/0.18)]">
      <span aria-hidden className="absolute top-[18px] left-1/2 h-4 w-16 -translate-x-1/2 bg-sidebar rounded-[9px]" />
      <div aria-hidden className="flex h-full flex-col gap-3.5 overflow-hidden bg-background rounded-[24px] px-[18px] pt-[30px] pb-[18px]">
        <div>
          <p key={shopName} className="title animate-pop text-xl [overflow-wrap:anywhere]">
            {shopName}
          </p>
          <p className="text-muted-foreground mt-1 text-[13px]">{place}</p>
        </div>
        <div className="text-muted-foreground flex h-32 flex-col items-center justify-center gap-2 rounded-xl border-input border-[1.5px] border-dashed">
          <FileTextIcon className="size-6" />
          <span className="text-[13px]">Choose a file to print</span>
        </div>
        <span className="bg-border h-[9px] w-[82%] rounded-full" />
        <span className="bg-border h-[9px] w-[58%] rounded-full" />
        <span className="bg-primary mt-auto flex h-10 items-center justify-center text-primary-foreground rounded-[10px] text-[13px] font-semibold">Continue</span>
      </div>
    </div>
  );
}

/** A phone with a QR code on its screen: where every order starts. */
function PhoneGlyph() {
  return (
    <svg width="56" height="56" viewBox="0 0 48 48" aria-hidden>
      <ellipse cx="24" cy="45" rx="12" ry="2" fill="#0b1723" opacity=".08" />
      <rect x="13" y="3" width="22" height="40" rx="4" fill="#0d2339" />
      <rect x="15.5" y="7" width="17" height="30" rx="1.5" fill="#ffffff" />
      <g fill="#0b1723">
        <path d="M18 14h5v5h-5zM25 14h5v5h-5zM18 21h5v5h-5z" />
        <path d="M19.2 15.2h2.6v2.6h-2.6zM26.2 15.2h2.6v2.6h-2.6zM19.2 22.2h2.6v2.6h-2.6z" fill="#ffffff" />
        <path d="M25 21h2v2h-2zM28 23h2v2h-2zM25 25h2v1h-2zM27 21h1v1h-1z" />
      </g>
      <rect x="21" y="39.3" width="6" height="1.6" rx=".8" fill="#4c5965" />
    </svg>
  );
}

function MarkGlyph() {
  return (
    <svg width="56" height="56" viewBox="0 0 48 48" aria-hidden>
      <ellipse cx="24" cy="45" rx="13" ry="2" fill="#0b1723" opacity=".08" />
      <circle cx="24" cy="22" r="17" fill="#16bbbc" />
      <g transform="translate(13.5 11.5) scale(.9)">
        <path d="M2.5 11.2 21 3.5l-6.6 17-3.1-7.4z" fill="#ffffff" />
        <path d="M11.3 13.1 21 3.5" stroke="#16bbbc" strokeWidth="1.4" fill="none" />
      </g>
    </svg>
  );
}

function FlowLink() {
  return (
    <svg viewBox="0 0 80 12" aria-hidden className="text-primary mt-[22px] hidden h-3 w-16 shrink-0 sm:block">
      <path className="animate-flow [stroke-dasharray:4_6]" d="M2 6h68" stroke="currentColor" strokeWidth="2" fill="none" />
      <path d="M70 2l6 4-6 4" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** How an order travels: phone, PrintGlider, the connector on the shop PC, the printer. */
export function OrderFlow() {
  const stations = [
    { art: <PhoneGlyph />, text: 'The customer scans the QR code and pays' },
    { art: <MarkGlyph />, text: 'PrintGlider checks the file and holds the money' },
    { art: <ConnectorGlyph tone="ok" size={56} />, text: 'The connector on your PC picks up the order' },
    { art: <PrinterGlyph tone="ok" size={56} />, text: 'Your printer prints it' },
  ];
  return (
    <div className="flex flex-wrap items-start justify-center gap-1 sm:flex-nowrap sm:justify-between">
      {stations.map((station, i) => (
        <div key={station.text} className="contents">
          {i > 0 ? <FlowLink /> : null}
          <div className="flex min-w-[7.5rem] flex-1 basis-0 flex-col items-center gap-2 text-ink-soft text-center text-[13px]">
            {station.art}
            <span>{station.text}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
