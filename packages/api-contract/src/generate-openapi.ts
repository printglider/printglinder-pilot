/**
 * Writes openapi.json from the contract (D-125). Run after changing a schema or a route:
 *   pnpm --filter @selfprint/api-contract gen:openapi
 * openapi.test.ts fails while the file in git is not the one this script writes.
 */
import { writeFileSync } from 'node:fs';
import { OPENAPI_FILE, serializeOpenApi } from './openapi-file.ts';

writeFileSync(OPENAPI_FILE, serializeOpenApi());
console.log(`wrote ${OPENAPI_FILE}`);
