import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { detectFileType } from './detect.ts';
import { rebuildPdf } from './rebuild-pdf.ts';
import { ACTIVE_CONTENT_MARKERS, hostilePdf, pdfText, simplePdf } from './test-fixtures.ts';
import { cliPdfTools, hasProgram } from './tools.ts';

/**
 * qpdf and pdftoppm exist in the Docker image (and CI), usually not on a developer's Windows machine.
 * Without them these tests are skipped, not failed. Run them with:
 *   docker compose run --rm --no-deps doc-worker pnpm --filter @selfprint/doc-worker test
 * (all 49 tests pass there, these included).
 */
const haveTools = (await hasProgram('qpdf')) && (await hasProgram('pdftoppm', '-v'));
const tools = cliPdfTools({ timeoutMs: 30_000 });

describe.skipIf(!haveTools)('external PDF tools (qpdf, pdftoppm)', () => {
  it('qpdf + rebuild: the full PDF pipeline leaves no active content', async () => {
    const { pdf, pageCount } = await rebuildPdf(await tools.normalize(await hostilePdf()));
    expect(pageCount).toBe(3);
    for (const marker of ACTIVE_CONTENT_MARKERS) expect(pdfText(pdf)).not.toContain(marker);
  });

  it('qpdf removes owner-only encryption (no password needed to open)', async () => {
    const doc = await PDFDocument.load(await simplePdf(1));
    doc.encrypt({ userPassword: '', ownerPassword: 'owner', permissions: { printing: 'lowResolution' } });
    const { pageCount } = await rebuildPdf(await tools.normalize(await doc.save()));
    expect(pageCount).toBe(1);
  });

  it('qpdf refuses a PDF that needs a password to open: ENCRYPTED', async () => {
    const doc = await PDFDocument.load(await simplePdf(1));
    doc.encrypt({ userPassword: 'secret', ownerPassword: 'owner' });
    await expect(tools.normalize(await doc.save())).rejects.toMatchObject({ reason: 'ENCRYPTED' });
  });

  it('qpdf refuses garbage: CORRUPT', async () => {
    await expect(tools.normalize(new TextEncoder().encode('%PDF-1.7 nonsense'))).rejects.toMatchObject({ reason: 'CORRUPT' });
  });

  it('pdftoppm renders one PNG per requested page, in order', async () => {
    const previews = await tools.renderPreviews(await simplePdf(3), 2);
    expect(previews).toHaveLength(2);
    for (const p of previews) expect(detectFileType(p)).toBe('image/png');
  });
});
