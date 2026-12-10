'use client';

import type { PrinterResponse } from '@selfprint/api-contract';
import { COLOR_MODES } from '@selfprint/domain';
import { InkMark } from '@/components/art/glyphs';
import { formatCents } from '@/lib/format';
import { COLOR_MODE_SHORT_LABEL } from '@/lib/labels';
import { priceSummary } from './printer-rules';

/** The lowest price per side of each color, with its ink; "from" when paper sizes cost differently. */
export function PriceCell({ printer, onAdd }: { printer: PrinterResponse; onAdd: (() => void) | null }) {
  const summary = priceSummary(printer.prices);
  if (!summary.BW && !summary.COLOR) {
    return onAdd ? (
      <button type="button" onClick={onAdd} className="text-primary text-sm font-semibold underline-offset-4 hover:underline">
        Add prices
      </button>
    ) : (
      <span className="text-muted-foreground text-sm">No prices yet</span>
    );
  }
  return (
    <span className="grid gap-1 text-sm tabular-nums">
      {COLOR_MODES.map((mode) => {
        const price = summary[mode];
        return price ? (
          <span key={mode} className="flex items-center gap-2">
            <InkMark mode={mode} />
            <span>
              {COLOR_MODE_SHORT_LABEL[mode]} {price.from ? 'from ' : ''}
              <strong className="font-semibold">{formatCents(price.cents)}</strong>
            </span>
          </span>
        ) : null;
      })}
    </span>
  );
}
