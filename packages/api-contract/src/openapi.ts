import { z } from 'zod';
import { routes, errorCodes, type RouteDefinition } from './routes.ts';

/**
 * Builds the OpenAPI 3.1 document of the contract (D-125), without dependencies: OpenAPI 3.1 schemas are JSON
 * Schema 2020-12, which `z.toJSONSchema` already writes.
 *
 * - Schemas with an `id` (`.meta({ id })`) become `components.schemas`, referenced with `$ref`.
 * - Request bodies are written as input (a field with a default is optional); everything else as output.
 * - Each error status is ApiError with `code` narrowed to the route's codes.
 */

type Json = Record<string, unknown>;

const COMPONENTS = '#/components/schemas/';
const uri = (id: string) => `${COMPONENTS}${id}`;

function idOf(schema: z.ZodType): string | undefined {
  return z.globalRegistry.get(schema)?.id;
}

/** Converts a schema that has no named parts inside (a path parameter, a header). */
function inline(schema: z.ZodType): Json {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' }) as Json;
  if ('$defs' in json || '$ref' in json) throw new Error('inline() only takes schemas without named parts');
  return json;
}

function ref(schema: z.ZodType, where: string): Json {
  const id = idOf(schema);
  if (!id) throw new Error(`${where}: give the schema an id with .meta({ id }) so it becomes a named component`);
  return { $ref: uri(id) };
}

function components(bodyIds: ReadonlySet<string>): Record<string, Json> {
  const pass = (io: 'input' | 'output') =>
    (z.toJSONSchema(z.globalRegistry, { target: 'draft-2020-12', io, uri }) as { schemas: Record<string, Json> }).schemas;
  const input = pass('input');
  const output = pass('output');
  const result: Record<string, Json> = {};
  for (const id of Object.keys(output).sort()) {
    const { $schema: _s, $id: _i, ...json } = (bodyIds.has(id) ? input[id] : output[id]) as Json;
    result[id] = json;
  }
  return result;
}

const toOpenApiPath = (path: string) => path; // routes already use {param}

function operation(id: string, route: RouteDefinition): Json {
  const where = `${route.method} ${route.path}`;
  const parameters = [
    ...Object.entries(route.params ?? {}).map(([name, schema]) => ({ name, in: 'path', required: true, schema: inline(schema) })),
    ...Object.entries(route.headers ?? {}).map(([name, schema]) => ({ name, in: 'header', required: true, schema: inline(schema) })),
  ];
  const responses: Record<string, Json> = {
    [route.success.status]: {
      description: 'Success',
      content: { 'application/json': { schema: ref(route.success.schema, where) } },
    },
  };
  for (const [status, codes] of errorCodes(route)) {
    responses[status] = {
      description: codes.join(', '),
      content: {
        'application/json': {
          schema: { allOf: [{ $ref: uri('ApiError') }], properties: { code: { type: 'string', enum: [...codes] } } },
        },
      },
    };
  }
  responses['500'] = {
    description: 'INTERNAL_ERROR',
    content: { 'application/json': { schema: { allOf: [{ $ref: uri('ApiError') }], properties: { code: { const: 'INTERNAL_ERROR' } } } } },
  };

  return {
    operationId: id,
    tags: [route.tag],
    summary: route.summary,
    ...(route.access === 'public' ? { security: [] } : { security: [{ [route.access === 'order' ? 'orderToken' : 'adminToken']: [] }] }),
    ...(route.access === 'owner' ? { description: 'OWNER only: a STAFF member gets 403 OWNER_ONLY (D-115).' } : {}),
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(route.body ? { requestBody: { required: true, content: { 'application/json': { schema: ref(route.body, where) } } } } : {}),
    responses,
  };
}

export function buildOpenApiDocument(): Json {
  const bodyIds = new Set<string>();
  for (const route of Object.values(routes) as RouteDefinition[]) {
    const id = route.body && idOf(route.body);
    if (id) bodyIds.add(id);
  }

  const paths: Record<string, Record<string, Json>> = {};
  for (const [id, route] of Object.entries(routes) as [string, RouteDefinition][]) {
    const path = (paths[toOpenApiPath(route.path)] ??= {});
    path[route.method.toLowerCase()] = operation(id, route);
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Self Print API',
      version: '1',
      description:
        'Generated from packages/api-contract (D-125): do not edit by hand. Run `pnpm --filter @selfprint/api-contract gen:openapi`.\n\n' +
        'Every error is an ApiError: decide by `code`, never by `message` (D-123). Besides the codes each operation lists, ' +
        'any call may get one of the generic errors (GENERIC_ERROR_CODES): 400 VALIDATION_FAILED (malformed JSON), ' +
        '404 NOT_FOUND (unknown route), 413 PAYLOAD_TOO_LARGE and 500 INTERNAL_ERROR.',
    },
    servers: [{ url: 'http://localhost:3000', description: 'Local backend (docker compose, D-072)' }],
    tags: [
      { name: 'checkout', description: 'The customer: no account, the order token as Bearer (D-061).' },
      { name: 'admin', description: "The shop's panel: the login provider's token as Bearer (D-111)." },
    ],
    paths,
    components: {
      securitySchemes: {
        orderToken: { type: 'http', scheme: 'bearer', description: 'accessToken from POST /q/{token}/orders, sent once (D-061).' },
        adminToken: { type: 'http', scheme: 'bearer', description: 'Login token (Clerk). Locally: fake-admin:<auth_provider_id> (D-111).' },
      },
      schemas: components(bodyIds),
    },
  };
}
