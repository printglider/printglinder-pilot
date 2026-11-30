/**
 * Writes JSON Schema files for the Go Edge Connector (structs can be generated or checked against them).
 * Run: pnpm --filter @selfprint/edge-protocol gen:json-schema
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AgentToCloud, CloudToAgent, PairRequest, PairResponse } from './messages.ts';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'json-schema');
mkdirSync(outDir, { recursive: true });

const schemas = { 'agent-to-cloud': AgentToCloud, 'cloud-to-agent': CloudToAgent, 'pair-request': PairRequest, 'pair-response': PairResponse };

for (const [name, schema] of Object.entries(schemas)) {
  const file = join(outDir, `${name}.schema.json`);
  writeFileSync(file, JSON.stringify(z.toJSONSchema(schema, { target: 'draft-2020-12' }), null, 2) + '\n');
  console.log(`wrote ${file}`);
}
