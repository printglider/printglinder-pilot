import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiDocument } from './openapi.ts';

/** packages/api-contract/openapi.json: generated, kept in git so the frontends and reviewers see every change. */
export const OPENAPI_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'openapi.json');

export function serializeOpenApi(): string {
  return JSON.stringify(buildOpenApiDocument(), null, 2) + '\n';
}
