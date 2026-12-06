/**
 * Builds test files in memory (only imported by *.test.ts). No binary fixtures in git:
 * every file says in code exactly what it contains.
 */
import { crc32, deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib';

/** A PDF with `pages` pages of text. */
export async function simplePdf(pages = 3): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) doc.addPage([612, 792]).drawText(`Page ${i}`, { x: 72, y: 700, size: 24, font });
  return doc.save({ useObjectStreams: false });
}

/**
 * A PDF carrying every active feature we strip: JavaScript on open, document-level JavaScript,
 * an attached file, a form, a link annotation that runs JavaScript, and a page action.
 */
export async function hostilePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) doc.addPage([612, 792]).drawText(`Visible text ${i}`, { x: 72, y: 700, size: 24, font });
  const ctx = doc.context;
  const js = (code: string) => ctx.obj({ Type: 'Action', S: 'JavaScript', JS: PDFString.of(code) });

  doc.catalog.set(PDFName.of('OpenAction'), ctx.register(js('app.alert("open")')));
  const attached = ctx.register(ctx.stream('MZ fake executable', { Type: 'EmbeddedFile' }));
  doc.catalog.set(
    PDFName.of('Names'),
    ctx.obj({
      JavaScript: ctx.obj({ Names: [PDFString.of('evil'), ctx.register(js('this.exportDataObject()'))] }),
      EmbeddedFiles: ctx.obj({
        Names: [PDFString.of('payload.exe'), ctx.obj({ Type: 'Filespec', F: PDFString.of('payload.exe'), EF: { F: attached } })],
      }),
    }),
  );
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [] }));

  const page = doc.getPage(0);
  const link = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 100, 100], A: js('app.launchURL("x")') }));
  page.node.set(PDFName.of('Annots'), ctx.obj([link]));
  page.node.set(PDFName.of('AA'), ctx.obj({ O: ctx.register(ctx.obj({ S: 'Launch', F: PDFString.of('cmd.exe') })) }));
  return doc.save({ useObjectStreams: false });
}

/** Markers that must never appear in a sanitized PDF. */
export const ACTIVE_CONTENT_MARKERS = ['/JavaScript', '/JS', '/OpenAction', '/AA', '/EmbeddedFile', '/AcroForm', '/Annots', '/Launch'];

export function pdfText(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes);
}

/** A real (tiny) RGB PNG of the given size. */
export function png(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit, RGB, no interlace
  const raw = Buffer.alloc((width * 3 + 1) * height, 0x80); // gray pixels
  for (let y = 0; y < height; y++) raw[y * (width * 3 + 1)] = 0; // each scanline starts with filter 0
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(
    Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]),
  );
}

/**
 * A JPEG with only the headers a parser reads (APP1 Exif orientation + SOF0 size). pdf-lib embeds
 * JPEGs without decoding them, so this is enough to test sizing and rotation.
 */
export function jpeg(width: number, height: number, orientation = 1, littleEndian = false): Uint8Array {
  const u16 = (n: number, le = false) => (le ? [n & 0xff, n >> 8] : [n >> 8, n & 0xff]);
  const u32 = (n: number, le = false) => (le ? [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24] : [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
  const le = littleEndian;
  const tiff = [
    ...(le ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(42, le),
    ...u32(8, le), // IFD0 right after the header
    ...u16(1, le), // one entry
    ...u16(0x0112, le), ...u16(3, le), ...u32(1, le), ...u16(orientation, le), 0, 0,
    ...u32(0, le), // no next IFD
  ];
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]; // "Exif\0\0"
  const sof = [8, ...u16(height), ...u16(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe1, ...u16(exif.length + 2), ...exif,
    0xff, 0xc0, ...u16(sof.length + 2), ...sof,
    0xff, 0xd9,
  ]);
}
