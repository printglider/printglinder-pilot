import { degrees, PDFDocument, PDFName, type PDFPage } from '@cantoo/pdf-lib';
import type { ImageInfo } from './image-info.ts';
import { Rejection } from './rejection.ts';

export interface RebuiltPdf {
  readonly pdf: Uint8Array;
  readonly pageCount: number;
}

/**
 * Builds a NEW PDF that contains only the pages' visible content (D-084).
 *
 * Copying pages into an empty document leaves behind everything that lives at document level:
 * JavaScript (Names/JavaScript), the action run on open (OpenAction), attached files (EmbeddedFiles),
 * forms (AcroForm), outlines and metadata. Before copying, each page loses its annotations (links,
 * comments, form widgets) and its own actions (AA), which can also run JavaScript or open URLs.
 * qpdf has already drawn the printable annotations and filled-in form fields into the page content,
 * so nothing that would have printed is lost.
 */
export async function rebuildPdf(input: Uint8Array): Promise<RebuiltPdf> {
  try {
    const source = await PDFDocument.load(input, { updateMetadata: false });
    if (source.isEncrypted) throw new Rejection('ENCRYPTED', 'PDF is encrypted');

    const pageCount = source.getPageCount();
    if (pageCount === 0) throw new Rejection('NO_PAGES', 'PDF has no pages');

    for (const page of source.getPages()) {
      page.node.delete(PDFName.of('Annots'));
      page.node.delete(PDFName.of('AA'));
    }

    const output = await PDFDocument.create({ updateMetadata: false });
    const copied = await output.copyPages(source, source.getPageIndices());
    for (const page of copied) output.addPage(page);
    output.setProducer('Self Print');
    // No object streams: simpler output for printers, and lets tests read the result as text.
    return { pdf: await output.save({ useObjectStreams: false }), pageCount };
  } catch (error) {
    if (error instanceof Rejection) throw error;
    // pdf-lib is lenient when opening and fails later on broken structures: any parse error = unreadable file.
    const message = error instanceof Error ? error.message : String(error);
    throw new Rejection(/encrypt/i.test(message) ? 'ENCRYPTED' : 'CORRUPT', message);
  }
}

// US Letter in PDF points (1 pt = 1/72 in). Images become a Letter page; the printer scales to the paper chosen.
const LETTER = { width: 612, height: 792 };
const MARGIN = 18; // 1/4 in, inside the unprintable border of most printers

/**
 * One image -> a one-page PDF, upright according to its EXIF orientation, fitted inside a
 * Letter page (portrait or landscape, whichever suits the image) and centered.
 */
export async function imageToPdf(input: Uint8Array, type: 'image/jpeg' | 'image/png', info: ImageInfo): Promise<RebuiltPdf> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  let image;
  try {
    image = type === 'image/png' ? await doc.embedPng(input) : await doc.embedJpg(input);
  } catch (error) {
    throw new Rejection('CORRUPT', error instanceof Error ? error.message : String(error));
  }

  // Orientations 5..8 are rotated by 90 degrees: the upright image has width and height swapped.
  // (Mirrored variants 2, 4, 5, 7 are drawn as their closest rotation; mirroring is rare in practice.)
  const rotation = ROTATION_BY_ORIENTATION[info.orientation] ?? 0;
  const quarterTurn = rotation === 90 || rotation === 270;
  const uprightW = quarterTurn ? image.height : image.width;
  const uprightH = quarterTurn ? image.width : image.height;

  const landscape = uprightW > uprightH;
  const pageW = landscape ? LETTER.height : LETTER.width;
  const pageH = landscape ? LETTER.width : LETTER.height;
  const scale = Math.min((pageW - 2 * MARGIN) / uprightW, (pageH - 2 * MARGIN) / uprightH);
  const w = uprightW * scale; // upright size on the page
  const h = uprightH * scale;
  const x = (pageW - w) / 2;
  const y = (pageH - h) / 2;

  const page: PDFPage = doc.addPage([pageW, pageH]);
  // pdf-lib rotates counter-clockwise around the image's bottom-left corner, so move that corner to
  // where the rotated image still fills the box (x, y, w, h). The drawn size is the STORED size.
  const drawW = quarterTurn ? h : w;
  const drawH = quarterTurn ? w : h;
  const origin =
    rotation === 90 ? { x: x + w, y } : rotation === 180 ? { x: x + w, y: y + h } : rotation === 270 ? { x, y: y + h } : { x, y };
  page.drawImage(image, { x: origin.x, y: origin.y, width: drawW, height: drawH, rotate: degrees(rotation) });

  return { pdf: await doc.save({ useObjectStreams: false }), pageCount: 1 };
}

/**
 * EXIF orientation -> counter-clockwise rotation that makes the stored image upright.
 * 6 = "rotate 90 CW to view" (the usual portrait phone photo) = 270 CCW.
 */
const ROTATION_BY_ORIENTATION: Record<number, number> = { 1: 0, 2: 0, 3: 180, 4: 180, 5: 270, 6: 270, 7: 90, 8: 90 };
