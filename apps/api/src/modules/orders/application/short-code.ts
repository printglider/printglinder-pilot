import { randomInt } from 'node:crypto';

/**
 * Code the customer reads to the shop staff and that appears on the printer panel, e.g. "K7RX4M".
 * No 0/O, 1/I/L, 5/S, 8/B: easy to read aloud and to tell apart on a small screen (D-062).
 */
// 27 symbols: 27^6 ≈ 387 million codes per shop.
const ALPHABET = '234679ACDEFGHJKMNPQRTUVWXYZ';
export const SHORT_CODE_LENGTH = 6;

export function generateShortCode(): string {
  let code = '';
  for (let i = 0; i < SHORT_CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}
