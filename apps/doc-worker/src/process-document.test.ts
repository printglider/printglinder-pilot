import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { processDocument, type ProcessDeps, type ProcessLimits } from './process-document.ts';
import { imageToPdf, rebuildPdf } from './rebuild-pdf.ts';
import { runInSandbox } from './sandbox.ts';
import { jpeg, png, simplePdf } from './test-fixtures.ts';

const limits: ProcessLimits = { maxBytes: 1_000_000, maxPages: 5, maxImagePixels: 1_000_000, previewPages: 2 };

/** qpdf/pdftoppm stand-ins: normalize returns the input, previews are one fake PNG per page asked. */
function deps(overrides: Partial<ProcessDeps> = {}): ProcessDeps & { previewCalls: number[] } {
  const previewCalls: number[] = [];
  return {
    previewCalls,
    tools: {
      normalize: async (pdf) => pdf,
      renderPreviews: async (_pdf, pages) => {
        previewCalls.push(pages);
        return Array.from({ length: pages }, () => png(1, 1));
      },
    },
    // In-process here (fast); the real sandbox is covered below.
    sandbox: async (task) => (task.kind === 'rebuild-pdf' ? rebuildPdf(task.bytes) : imageToPdf(task.bytes, task.type, task.info)),
    ...overrides,
  };
}

describe('processDocument', () => {
  it('a PDF: sanitized, counted, previews for the first pages only, and a checksum of the OUTPUT', async () => {
    const d = deps();
    const result = await processDocument(await simplePdf(3), limits, d);
    expect(result).toMatchObject({ detectedType: 'application/pdf', pageCount: 3 });
    expect(result.previews).toHaveLength(2);
    expect(d.previewCalls).toEqual([2]);
    expect(result.sha256).toBe(createHash('sha256').update(result.pdf).digest('hex'));
  });

  it('an image becomes a one-page PDF', async () => {
    const result = await processDocument(png(30, 40), limits, deps());
    expect(result).toMatchObject({ detectedType: 'image/png', pageCount: 1 });
    expect(new TextDecoder().decode(result.pdf.subarray(0, 5))).toBe('%PDF-');
  });

  it.each([
    ['UNSUPPORTED_TYPE', () => new TextEncoder().encode('<html></html>')],
    ['FILE_TOO_LARGE', () => new Uint8Array(limits.maxBytes + 1)],
    ['IMAGE_TOO_LARGE', () => jpeg(2000, 1000)], // 2 MP > 1 MP limit, never decoded
    ['CORRUPT', () => new Uint8Array([0xff, 0xd8, 0xff, 0x00])],
  ])('rejects %s', async (reason, file) => {
    await expect(processDocument(file(), limits, deps())).rejects.toMatchObject({ reason });
  });

  it('rejects more pages than the printer allows', async () => {
    await expect(processDocument(await simplePdf(6), limits, deps())).rejects.toMatchObject({ reason: 'TOO_MANY_PAGES' });
  });

  it('lets temporary failures through as plain errors (retried, not rejected)', async () => {
    const failing = deps({ tools: { normalize: async () => Promise.reject(new Error('disk full')), renderPreviews: async () => [] } });
    await expect(processDocument(await simplePdf(1), limits, failing)).rejects.toThrow('disk full');
  });
});

describe('runInSandbox (real worker thread)', () => {
  const sandboxLimits = { timeoutMs: 20_000, memoryMb: 256 };

  it('rebuilds a PDF in a separate thread', async () => {
    const result = await runInSandbox({ kind: 'rebuild-pdf', bytes: await simplePdf(2) }, sandboxLimits);
    expect(result.pageCount).toBe(2);
  });

  it('carries rejections back from the thread', async () => {
    await expect(
      runInSandbox({ kind: 'rebuild-pdf', bytes: new TextEncoder().encode('%PDF-1.7 broken') }, sandboxLimits),
    ).rejects.toMatchObject({ reason: 'CORRUPT' });
  });

  it('kills the thread when it runs out of time', async () => {
    await expect(runInSandbox({ kind: 'rebuild-pdf', bytes: await simplePdf(1) }, { timeoutMs: 1, memoryMb: 256 })).rejects.toThrow(
      /timed out/,
    );
  });
});
