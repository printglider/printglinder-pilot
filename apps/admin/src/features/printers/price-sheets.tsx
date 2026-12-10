import type { PrinterResponse } from '@selfprint/api-contract';
import { COLOR_MODES, PAPER_SIZES } from '@selfprint/domain';
import { InkMark } from '@/components/art/glyphs';
import { formatCents } from '@/lib/format';
import { COLOR_MODE_LABEL, PAPER_SIZE_INCHES, PAPER_SIZE_LABEL, paperSizeInches } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { priceOf } from './printer-rules';

/** Each sheet is drawn at the same scale, so Letter, Legal and Tabloid compare at a glance. */
const PX_PER_INCH = 10;

/** A printer's prices on the paper they are for: each size offered, with its price per side in each color. */
export function PriceSheets({ prices }: { prices: PrinterResponse['prices'] }) {
  return (
    <div className="border-border flex flex-wrap items-end gap-x-14 gap-y-6 border-t pt-6 pb-1.5">
      {PAPER_SIZES.map((size) => {
        const { width, height } = PAPER_SIZE_INCHES[size];
        const offered = COLOR_MODES.some((mode) => priceOf(prices, size, mode) !== null);
        return (
          <figure key={size} className="flex items-end gap-4">
            <div
              aria-hidden
              style={{ width: width * PX_PER_INCH, height: height * PX_PER_INCH }}
              className={cn(
                'text-muted-foreground relative flex shrink-0 items-end justify-center pb-2 text-xs',
                offered ? 'paper-sheet' : 'border-idle border-[1.5px] border-dashed',
              )}
            >
              {offered ? (
                <span className="absolute inset-x-[14%] top-3.5 grid gap-1.5">
                  <i className="bg-border h-1 rounded-full" />
                  <i className="bg-border h-1 w-4/5 rounded-full" />
                  <i className="bg-hairline h-1 w-3/5 rounded-full" />
                </span>
              ) : null}
              {paperSizeInches(size)}
            </div>
            <figcaption className="grid gap-1 pb-0.5 text-sm">
              <strong className="text-[15px]">{PAPER_SIZE_LABEL[size]}</strong>
              {offered ? (
                COLOR_MODES.map((mode) => {
                  const cents = priceOf(prices, size, mode);
                  return cents === null ? null : (
                    <span key={mode} className="text-ink-soft flex items-center gap-2 whitespace-nowrap">
                      <InkMark mode={mode} />
                      {COLOR_MODE_LABEL[mode]} <b className="text-foreground font-semibold tabular-nums">{formatCents(cents)}</b>
                    </span>
                  );
                })
              ) : (
                <span className="text-muted-foreground">Not offered</span>
              )}
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}
