import { DomainError } from '../shared/domain-error.ts';

export const PAPER_SIZES = ['LETTER', 'LEGAL', 'TABLOID'] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

export const COLOR_MODES = ['BW', 'COLOR'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

/** What the customer chose on the checkout screen. */
export interface PrintOptions {
  readonly paperSize: PaperSize;
  readonly colorMode: ColorMode;
  readonly duplex: boolean;
  readonly copies: number;
}

/** Limits per shop/printer. Protect the printer queue and the customer's wallet from mistakes. */
export interface PrintLimits {
  readonly maxPages: number;
  readonly maxCopies: number;
}

export const DEFAULT_PRINT_LIMITS: PrintLimits = { maxPages: 200, maxCopies: 50 };

export function validatePrintRequest(pageCount: number, options: PrintOptions, limits: PrintLimits): void {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new DomainError('INVALID_PRINT_OPTIONS', `Document must have at least 1 page, got ${pageCount}`);
  }
  if (!Number.isInteger(options.copies) || options.copies < 1) {
    throw new DomainError('INVALID_PRINT_OPTIONS', `Copies must be an integer >= 1, got ${options.copies}`);
  }
  if (pageCount > limits.maxPages) {
    throw new DomainError('DOCUMENT_TOO_LARGE', `Document has ${pageCount} pages, limit is ${limits.maxPages}`);
  }
  if (options.copies > limits.maxCopies) {
    throw new DomainError('INVALID_PRINT_OPTIONS', `Copies ${options.copies} exceed limit ${limits.maxCopies}`);
  }
}

/** Printed sides. This is what the shop bills and what the commission is based on. */
export function impressionsFor(pageCount: number, options: PrintOptions): number {
  return pageCount * options.copies;
}

/** Physical sheets used. Informative (paper stock, printer counters); not used for price. */
export function sheetsFor(pageCount: number, options: PrintOptions): number {
  const sheetsPerCopy = options.duplex ? Math.ceil(pageCount / 2) : pageCount;
  return sheetsPerCopy * options.copies;
}
