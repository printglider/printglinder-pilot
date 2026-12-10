import { describe, expect, it } from 'vitest';
import { testPagePdf, type TestPageContent } from './test-page-pdf.js';

const content: TestPageContent = {
  printerName: 'Front desk',
  paperSize: 'LETTER',
  colorMode: 'COLOR',
  shortCode: 'K7RX4M',
  sentAt: new Date('2026-12-10T02:07:45.123Z'),
};
/** The PDF as text: every byte is one Latin-1 character. */
const pdf = (change: Partial<TestPageContent> = {}) => Buffer.from(testPagePdf({ ...content, ...change })).toString('latin1');

describe('testPagePdf', () => {
  it('is a one-page PDF whose cross-reference table points at every object', () => {
    const text = pdf();
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    expect(text).toContain('/Type /Pages /Kids [3 0 R] /Count 1');
    const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
    expect(text.slice(xref, xref + 5)).toBe('xref\n');
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((offset, i) => expect(text.slice(offset).startsWith(`${i + 1} 0 obj\n`)).toBe(true));
  });

  it('declares the exact length of its content', () => {
    const text = pdf({ printerName: 'Recepción' });
    const declared = Number(/\/Length (\d+) >>\nstream\n/.exec(text)?.[1]);
    const start = text.indexOf('stream\n') + 'stream\n'.length;
    expect(text.indexOf('\nendstream') - start).toBe(declared);
  });

  it.each([
    ['LETTER', '612 792'],
    ['LEGAL', '612 1008'],
    ['TABLOID', '792 1224'],
  ] as const)('a %s page measures %s points', (paperSize, box) => {
    expect(pdf({ paperSize })).toContain(`/MediaBox [0 0 ${box}]`);
  });

  it('says what it was sent for, with the code and the time in UTC', () => {
    const text = pdf();
    expect(text).toContain('(Printer: Front desk)');
    expect(text).toContain('(Paper: Letter \\(8.5 x 11 in\\))');
    expect(text).toContain('(Color: Color)');
    expect(text).toContain('(Code: K7RX4M)');
    expect(text).toContain('(Sent: 2026-12-10 02:07 UTC)');
  });

  it('draws CMYK squares in color and only grays in black and white', () => {
    expect(pdf({ colorMode: 'COLOR' })).toMatch(/1 0 0 0 k 72 \d+ 72 72 re f/);
    const bw = pdf({ colorMode: 'BW' });
    expect(bw).toContain('(Color: Black & white)');
    expect(bw).toMatch(/0\.35 g \d+ \d+ 72 72 re f/);
    expect(bw).not.toMatch(/\d k \d/);
  });

  it('escapes what would break the PDF and prints "?" for what WinAnsi cannot show', () => {
    expect(pdf({ printerName: 'Back (2nd) \\ Recepción 🖨\nfloor' })).toContain('(Printer: Back \\(2nd\\) \\\\ Recepción ??floor)');
  });

  it('cuts a very long printer name so it stays on the page', () => {
    expect(pdf({ printerName: 'x'.repeat(100) })).toContain(`(Printer: ${'x'.repeat(57)}...)`);
  });
});
