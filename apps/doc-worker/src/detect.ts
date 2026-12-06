import type { UploadContentType } from '@selfprint/domain';

/**
 * The real type of a file from its first bytes ("magic numbers"), ignoring the name and what the
 * browser declared (D-084). Returns null for anything we do not print.
 */
export function detectFileType(bytes: Uint8Array): UploadContentType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  // "%PDF-". Readers accept it within the first 1024 bytes (some generators prepend junk), so do we.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (head.includes('%PDF-')) return 'application/pdf';
  return null;
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((b, i) => bytes[i] === b);
}
