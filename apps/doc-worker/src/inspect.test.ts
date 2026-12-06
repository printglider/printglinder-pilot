import { describe, expect, it } from 'vitest';
import { detectFileType } from './detect.ts';
import { readImageInfo } from './image-info.ts';
import { jpeg, png, simplePdf } from './test-fixtures.ts';

describe('detectFileType (by content, not by name)', () => {
  it('recognizes PDF, JPEG and PNG', async () => {
    expect(detectFileType(await simplePdf(1))).toBe('application/pdf');
    expect(detectFileType(jpeg(10, 10))).toBe('image/jpeg');
    expect(detectFileType(png(2, 2))).toBe('image/png');
  });

  it('accepts a PDF header after some leading junk, like PDF readers do', () => {
    expect(detectFileType(new TextEncoder().encode('\r\n\r\n%PDF-1.7\n...'))).toBe('application/pdf');
  });

  it.each([
    ['HTML pretending to be a PDF', '<html><script>alert(1)</script></html>'],
    ['SVG', '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'],
    ['a ZIP (docx, xlsx...)', 'PK\u0003\u0004rest'],
    ['an executable', 'MZ\u0090\u0000'],
    ['empty', ''],
  ])('rejects %s', (_, content) => {
    expect(detectFileType(new TextEncoder().encode(content))).toBeNull();
  });
});

describe('readImageInfo (header only, no decoding)', () => {
  it('reads PNG size', () => {
    expect(readImageInfo(png(37, 21), 'image/png')).toEqual({ width: 37, height: 21, orientation: 1 });
  });

  it.each([false, true])('reads JPEG size and EXIF orientation (little-endian EXIF: %s)', (le) => {
    expect(readImageInfo(jpeg(4032, 3024, 6, le), 'image/jpeg')).toEqual({ width: 4032, height: 3024, orientation: 6 });
  });

  it('reports the declared size of a would-be decompression bomb without decoding it', () => {
    // 60000 x 60000 = 3.6 gigapixels in a file of a few dozen bytes.
    expect(readImageInfo(jpeg(60_000, 60_000), 'image/jpeg')).toMatchObject({ width: 60_000, height: 60_000 });
  });

  it('returns null for truncated or garbage headers', () => {
    expect(readImageInfo(png(10, 10).subarray(0, 20), 'image/png')).toBeNull();
    expect(readImageInfo(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]), 'image/jpeg')).toBeNull();
    expect(readImageInfo(new Uint8Array([0xff, 0xd8, 0x00, 0x00]), 'image/jpeg')).toBeNull();
  });
});
