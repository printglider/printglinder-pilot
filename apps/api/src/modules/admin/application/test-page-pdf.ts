import type { ColorMode, PaperSize } from '@selfprint/domain';

/** Page sizes in PDF points (1/72 in). */
const PAGE_SIZE: Readonly<Record<PaperSize, readonly [width: number, height: number]>> = {
  LETTER: [612, 792],
  LEGAL: [612, 1008],
  TABLOID: [792, 1224],
};

const PAPER_TEXT: Readonly<Record<PaperSize, string>> = {
  LETTER: 'Letter (8.5 x 11 in)',
  LEGAL: 'Legal (8.5 x 14 in)',
  TABLOID: 'Tabloid (11 x 17 in)',
};

/** Four squares that show at a glance whether the page came out in color (CMYK) or in black and white (grays). */
const SWATCHES: Readonly<Record<ColorMode, readonly string[]>> = {
  COLOR: ['1 0 0 0 k', '0 1 0 0 k', '0 0 1 0 k', '0 0 0 1 k'],
  BW: ['0 g', '0.35 g', '0.6 g', '0.85 g'],
};

/** Longest printer name printed whole: at 12 pt, a longer one could run off a Letter page. */
const MAX_NAME_CHARS = 60;

/** The test page is one page: its document and its job tell the connector so (pageCount, expectedImpressions). */
export const TEST_PAGE_PAGES = 1;

export interface TestPageContent {
  readonly printerName: string;
  readonly paperSize: PaperSize;
  readonly colorMode: ColorMode;
  readonly shortCode: string;
  readonly sentAt: Date;
}

/**
 * The test page as a PDF (D-149). It is built here, so it needs neither the doc-worker nor a stored file, and it says
 * which printer, paper and color it was sent for, with the order's code to match the paper with the admin.
 * Plain PDF 1.4 with the standard Helvetica font, nothing embedded: any printer that takes PDF prints it.
 * The text is WinAnsi (Latin-1): a character outside it, possible in a printer name, prints as "?".
 */
export function testPagePdf(content: TestPageContent): Uint8Array {
  const [width, height] = PAGE_SIZE[content.paperSize];
  const left = 72;
  const ops: string[] = [];
  let y = height - 108;
  const line = (size: number, text: string, gap: number): void => {
    ops.push(`BT /F1 ${size} Tf ${left} ${y} Td (${pdfText(text)}) Tj ET`);
    y -= gap;
  };

  line(28, 'Self Print test page', 40);
  line(12, 'If you can read this, the printer and its connector work.', 36);
  line(12, `Printer: ${truncate(content.printerName, MAX_NAME_CHARS)}`, 20);
  line(12, `Paper: ${PAPER_TEXT[content.paperSize]}`, 20);
  line(12, `Color: ${content.colorMode === 'COLOR' ? 'Color' : 'Black & white'}`, 20);
  line(12, `Code: ${content.shortCode}`, 20);
  line(12, `Sent: ${content.sentAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`, 44);

  const side = 72;
  y -= side;
  SWATCHES[content.colorMode].forEach((fill, i) => ops.push(`${fill} ${left + i * (side + 18)} ${y} ${side} ${side} re f`));
  y -= 44;
  ops.push('0 g'); // the swatches left another fill color; text is drawn with it
  line(10, 'Free of charge: a test page is never a sale.', 0);

  return pdfDocument(width, height, ops.join('\n'));
}

/** Catalog, one page, its content and the font, with the cross-reference table that points at each object. */
function pdfDocument(width: number, height: number, stream: string): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  // One byte per character (pdfText keeps everything in Latin-1), so string offsets are byte offsets.
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A PDF literal string in WinAnsi: printable Latin-1 only, with \ ( ) escaped. Anything else becomes "?". */
function pdfText(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    const printable = (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff);
    const safe = printable ? ch : '?';
    out += safe === '\\' || safe === '(' || safe === ')' ? `\\${safe}` : safe;
  }
  return out;
}

function truncate(value: string, max: number): string {
  const chars = [...value];
  return chars.length <= max ? value : `${chars.slice(0, max - 3).join('')}...`;
}
