import { Fragment } from 'react';
import { StatusIcon } from '@/components/app/status-icon';
import type { PrinterReport } from '@/lib/ipp-reasons';
import { cn } from '@/lib/utils';

/**
 * What is reported about a printer, one line each (D-157): the glyph of what it is about, in its tone, then the words.
 * Codes PrintGlider doesn't recognize are shown as codes, never in the panel's own words (D-156).
 */
export function PrinterReports({ reports, className }: { reports: readonly PrinterReport[]; className?: string }) {
  if (reports.length === 0) return null;
  return (
    <ul className={cn('grid gap-1', className)}>
      {reports.map((report) => (
        <li key={`${report.glyph}:${report.text}`} className="flex items-start gap-2">
          <StatusIcon glyph={report.glyph} tone={report.tone} className="mt-0.5" />
          <span className="min-w-0">
            {report.text}
            {report.codes.length > 0 ? (
              <>
                : <CodeList codes={report.codes} more={report.moreCodes} />
              </>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** "a", "a and b", "a, b and c", "a, b, c and 2 more": the codes in mono, the words between them in the text's font. */
function CodeList({ codes, more }: { codes: readonly string[]; more: number }) {
  return (
    <>
      {codes.map((code, i) => (
        <Fragment key={code}>
          {i === 0 ? null : i === codes.length - 1 && more === 0 ? ' and ' : ', '}
          <span className="font-mono text-[13px] break-words">{code}</span>
        </Fragment>
      ))}
      {more > 0 ? ` and ${more} more` : null}
    </>
  );
}
