/**
 * Width, height and EXIF orientation read from the image HEADER, without decoding the pixels.
 * Lets us refuse a "decompression bomb" (a tiny file that expands to gigabytes) before decoding (D-084).
 */
export interface ImageInfo {
  readonly width: number;
  readonly height: number;
  /** EXIF orientation 1..8; 1 = as stored. Phone photos are often stored sideways with 6 or 8. */
  readonly orientation: number;
}

export function readImageInfo(bytes: Uint8Array, type: 'image/jpeg' | 'image/png'): ImageInfo | null {
  return type === 'image/png' ? readPng(bytes) : readJpeg(bytes);
}

function readPng(b: Uint8Array): ImageInfo | null {
  // Signature (8) + IHDR length (4) + "IHDR" (4), then width and height as big-endian uint32.
  if (b.length < 24 || String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!) !== 'IHDR') return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height, orientation: 1 } : null;
}

function readJpeg(b: Uint8Array): ImageInfo | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let orientation = 1;
  let offset = 2; // after SOI (FF D8)
  while (offset + 4 <= b.length) {
    if (b[offset] !== 0xff) return null;
    const marker = b[offset + 1]!;
    if (marker === 0xff) {
      offset += 1; // fill byte
      continue;
    }
    const length = view.getUint16(offset + 2);
    if (length < 2) return null;
    const segment = offset + 4;
    if (marker === 0xe1) orientation = readExifOrientation(b, segment, length - 2) ?? orientation;
    // SOF0..SOF15 carry the frame size, except C4 (DHT), C8 (JPG) and CC (DAC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (segment + 5 > b.length) return null;
      const height = view.getUint16(segment + 1);
      const width = view.getUint16(segment + 3);
      return width > 0 && height > 0 ? { width, height, orientation } : null;
    }
    if (marker === 0xda) return null; // start of scan before any frame header: malformed
    offset = segment + length - 2;
  }
  return null;
}

/** Tag 0x0112 of IFD0 inside the "Exif\0\0" APP1 segment. Returns null if absent or malformed. */
function readExifOrientation(b: Uint8Array, start: number, length: number): number | null {
  const end = Math.min(start + length, b.length);
  if (end - start < 14 || String.fromCharCode(...b.subarray(start, start + 4)) !== 'Exif') return null;
  const tiff = start + 6;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const little = b[tiff] === 0x49; // "II" = little-endian, "MM" = big-endian
  if (!little && b[tiff] !== 0x4d) return null;
  const ifd = tiff + view.getUint32(tiff + 4, little);
  if (ifd + 2 > end) return null;
  const entries = view.getUint16(ifd, little);
  for (let i = 0; i < entries; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return null;
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}
