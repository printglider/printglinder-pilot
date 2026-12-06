import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { imageToPdf, rebuildPdf } from './rebuild-pdf.ts';
import { ACTIVE_CONTENT_MARKERS, hostilePdf, jpeg, pdfText, png, simplePdf } from './test-fixtures.ts';

describe('rebuildPdf', () => {
  it('the hostile fixture really contains every active feature (otherwise the next test proves nothing)', async () => {
    const text = pdfText(await hostilePdf());
    for (const marker of ACTIVE_CONTENT_MARKERS) expect(text).toContain(marker);
  });

  it('removes JavaScript, actions, attachments, forms and annotations, keeping every page', async () => {
    const { pdf, pageCount } = await rebuildPdf(await hostilePdf());
    expect(pageCount).toBe(3);
    const text = pdfText(pdf);
    for (const marker of ACTIVE_CONTENT_MARKERS) expect(text, `still contains ${marker}`).not.toContain(marker);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(3);
  });

  it('keeps the visible content', async () => {
    const { pdf } = await rebuildPdf(await simplePdf(2));
    // The drawn text is in the page content stream (hex-encoded glyphs by pdf-lib), plus the font.
    expect(pdfText(pdf)).toContain('/Helvetica');
    expect((await PDFDocument.load(pdf)).getPage(1).getSize()).toEqual({ width: 612, height: 792 });
  });

  it('rejects garbage as CORRUPT', async () => {
    await expect(rebuildPdf(new TextEncoder().encode('%PDF-1.7 this is not a pdf'))).rejects.toMatchObject({ reason: 'CORRUPT' });
  });

  it('rejects a password-protected PDF as ENCRYPTED', async () => {
    const doc = await PDFDocument.load(await simplePdf(1));
    doc.encrypt({ userPassword: 'secret', ownerPassword: 'owner' });
    await expect(rebuildPdf(await doc.save())).rejects.toMatchObject({ reason: 'ENCRYPTED' });
  });
});

describe('imageToPdf', () => {
  it('turns a landscape PNG into one landscape Letter page', async () => {
    const { pdf, pageCount } = await imageToPdf(png(40, 20), 'image/png', { width: 40, height: 20, orientation: 1 });
    expect(pageCount).toBe(1);
    expect((await PDFDocument.load(pdf)).getPage(0).getSize()).toEqual({ width: 792, height: 612 });
  });

  it('a phone photo stored sideways (EXIF 6) ends up on a PORTRAIT page', async () => {
    // Stored 4032 x 3024 (landscape) but meant to be viewed rotated: upright it is portrait.
    const { pdf } = await imageToPdf(jpeg(4032, 3024, 6), 'image/jpeg', { width: 4032, height: 3024, orientation: 6 });
    expect((await PDFDocument.load(pdf)).getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  });

  it('rejects an image pdf-lib cannot embed as CORRUPT', async () => {
    await expect(
      imageToPdf(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), 'image/png', { width: 1, height: 1, orientation: 1 }),
    ).rejects.toMatchObject({ reason: 'CORRUPT' });
  });
});
