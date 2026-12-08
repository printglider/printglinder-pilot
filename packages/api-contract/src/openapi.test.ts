import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildOpenApiDocument } from './openapi.ts';
import { OPENAPI_FILE } from './openapi-file.ts';
import { routes, type RouteDefinition } from './routes.ts';

// The test walks a generated JSON document; `any` keeps it readable, and the document's shape is what it checks.
type Json = Record<string, any>;
const doc = buildOpenApiDocument() as Json;

function collectRefs(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => collectRefs(v, found));
  else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      if (key === '$ref' && typeof v === 'string') found.push(v);
      else collectRefs(v, found);
    }
  }
  return found;
}

describe('openapi.json (D-125)', () => {
  it('is up to date with the contract: run `pnpm --filter @selfprint/api-contract gen:openapi` after a change', () => {
    const committed = JSON.parse(readFileSync(OPENAPI_FILE, 'utf8'));
    expect(committed).toEqual(doc);
  });

  it('has one operation per route, with a unique operationId', () => {
    const operations = Object.values(doc.paths as Json).flatMap((byMethod) => Object.values(byMethod as Json));
    expect(operations).toHaveLength(Object.keys(routes).length);
    expect(new Set(operations.map((op) => op.operationId)).size).toBe(operations.length);
  });

  it('resolves every $ref to a component', () => {
    const schemas = doc.components.schemas as Json;
    for (const ref of collectRefs(doc)) {
      expect(ref).toMatch(/^#\/components\/schemas\//);
      expect(schemas[ref.slice('#/components/schemas/'.length)], ref).toBeDefined();
    }
  });

  it('declares every {parameter} of each path, and nothing else', () => {
    for (const [path, byMethod] of Object.entries(doc.paths as Json)) {
      const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      for (const op of Object.values(byMethod as Json)) {
        const declared = ((op.parameters ?? []) as Json[]).filter((p) => p.in === 'path').map((p) => p.name).sort();
        expect(declared, `${path} ${op.operationId}`).toEqual(inPath);
      }
    }
  });

  it('writes request bodies as input: a field with a default is optional', () => {
    const body = doc.components.schemas.LocationCreateBody;
    expect(body.required).not.toContain('timezone');
    expect(body.properties.timezone.default).toBe('America/New_York');
  });

  it('gives the same schema in input and output for everything but request bodies, so a $ref means one thing', () => {
    const uri = (id: string) => `#/components/schemas/${id}`;
    const pass = (io: 'input' | 'output') =>
      (z.toJSONSchema(z.globalRegistry, { target: 'draft-2020-12', io, uri }) as { schemas: Json }).schemas;
    const input = pass('input');
    const output = pass('output');
    const bodies = new Set(
      (Object.values(routes) as RouteDefinition[]).flatMap((r) => (r.body ? [z.globalRegistry.get(r.body)?.id] : [])),
    );
    for (const id of Object.keys(output)) {
      if (!bodies.has(id)) expect(input[id], id).toEqual(output[id]);
    }
  });
});
