/**
 * Creates apps/api/.env from .env.example with a fresh random QR key, if .env does not exist yet.
 * Never overwrites: an existing .env may hold a key already printed on dev stickers.
 * Run: pnpm --filter @selfprint/api env:init
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..');
const target = join(dir, '.env');

if (existsSync(target)) {
  console.log('apps/api/.env already exists; left untouched.');
} else {
  const example = readFileSync(join(dir, '.env.example'), 'utf8');
  writeFileSync(target, example.replace('REPLACE_WITH_BASE64_32_BYTES', randomBytes(32).toString('base64')));
  console.log('Created apps/api/.env with a random QR key.');
}
