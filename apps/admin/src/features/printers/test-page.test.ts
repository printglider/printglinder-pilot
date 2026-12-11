import type { AdminOrderResponse } from '@selfprint/api-contract';
import { describe, expect, it } from 'vitest';
import { testPageNotPrintedText, testPagePdf } from './test-page';

const text = (pdf: Uint8Array) => Array.from(pdf, (c) => String.fromCharCode(c)).join('');
const sheet = { printer: 'Front desk', shop: 'Sunshine Prints - Brickell', code: 'K7P2QM', when: 'Thu, 10 Dec 2026 16:00:00 GMT' };

describe('testPagePdf', () => {
  it('is one page of the chosen paper', () => {
    expect(text(testPagePdf({ ...sheet, paperSize: 'LETTER', colorMode: 'BW' }))).toContain('/MediaBox [0 0 612 792]');
    expect(text(testPagePdf({ ...sheet, paperSize: 'LEGAL', colorMode: 'BW' }))).toContain('/MediaBox [0 0 612 1008]');
    expect(text(testPagePdf({ ...sheet, paperSize: 'TABLOID', colorMode: 'BW' }))).toContain('/MediaBox [0 0 792 1224]');
  });

  it('says what was tested, and has color patches only on a color test', () => {
    const bw = text(testPagePdf({ ...sheet, paperSize: 'LETTER', colorMode: 'BW' }));
    const color = text(testPagePdf({ ...sheet, paperSize: 'LEGAL', colorMode: 'COLOR' }));
    expect(bw).toContain('(Paper: Letter, black & white)');
    expect(bw).toContain('(Test code: K7P2QM)');
    expect(color).toContain('(Paper: Legal, color)');
    expect(bw).not.toMatch(/ rg /);
    expect(color.match(/ rg /g)).toHaveLength(6);
  });

  it('has a valid cross-reference table: every offset points at its object', () => {
    for (const paperSize of ['LETTER', 'LEGAL', 'TABLOID'] as const) {
      const pdf = text(testPagePdf({ ...sheet, paperSize, colorMode: 'COLOR' }));
      const xrefAt = Number(/startxref\n(\d+)/.exec(pdf)?.[1]);
      expect(pdf.slice(xrefAt, xrefAt + 4)).toBe('xref');
      const offsets = [...pdf.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
      expect(offsets).toHaveLength(5);
      offsets.forEach((offset, i) => expect(pdf.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true));
    }
  });
});

describe('testPageNotPrintedText (D-155)', () => {
  type Job = AdminOrderResponse['jobs'][number];
  const job = (state: Job['state'], done: number | null, errorCode: string | null): Job => ({
    attempt: 1,
    state,
    expectedImpressions: 1,
    impressionsCompleted: done,
    errorCode,
    dispatchedAt: '2026-12-10T16:00:00.000Z',
  });
  const order = (status: AdminOrderResponse['status'], jobs: Job[]) => ({ status, printer: { id: 'p', name: 'Front desk' }, jobs });

  it("says what the printer said, in the order page's words, with the test code", () => {
    expect(testPageNotPrintedText(order('NEEDS_ATTENTION', [job('REJECTED', 0, 'media-empty-error')]), 'NEEDS_ATTENTION', 'K7P2QM')).toBe(
      "Front desk didn't print it. The printer says: out of paper. Test code K7P2QM.",
    );
    expect(testPageNotPrintedText(order('NEEDS_ATTENTION', [job('FAILED', 0, 'PRINTER_OFFLINE')]), 'NEEDS_ATTENTION', 'K7P2QM')).toBe(
      'Printing stopped on Front desk before the end. The printer was offline. Test code K7P2QM.',
    );
  });

  it('says when it never reached the printer', () => {
    expect(testPageNotPrintedText(order('CANCELLED', []), 'CANCELLED', 'K7P2QM')).toBe('It never reached Front desk. Test code K7P2QM.');
  });

  it("falls back to the order's state in words when the admin view didn't load", () => {
    expect(testPageNotPrintedText(null, 'PARTIAL', 'K7P2QM')).toBe("The printer didn't finish it: partly printed. Test code K7P2QM.");
  });
});
