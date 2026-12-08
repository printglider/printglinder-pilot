import type { INestApplication } from '@nestjs/common';
import { contractProblems, routes, unroutedProblems, type RouteDefinition } from '@selfprint/api-contract';
import type { NextFunction, Request, Response } from 'express';

/**
 * Routes with a contract of their own, outside @selfprint/api-contract: the load balancer's health check, the
 * connector's pairing (packages/edge-protocol) and the payment provider's webhooks (D-124).
 */
export const OUTSIDE_THE_CONTRACT = new Set(['GET /health', 'POST /agent/v1/pair', 'POST /webhooks/payments/:provider']);

/** `/orders/{id}` (OpenAPI, the contract) -> `/orders/:id` (Express, what Nest registers). */
export const expressPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1');

const CONTRACT = new Map((Object.values(routes) as RouteDefinition[]).map((r) => [`${r.method} ${expressPath(r.path)}`, r]));

/**
 * Every e2e test checks the contract on every response, errors included (D-124). A response that breaks it (a field
 * the contract does not list, a date that is not an ISO string, an undeclared status or error code, a route with no
 * contract) is replaced by a 500 CONTRACT_VIOLATION that lists the problems, so the test that caused it fails.
 * Installed by createTestApp, before the routes.
 */
export function installContractCheck(app: INestApplication): void {
  app.use((req: Request, res: Response, next: NextFunction) => {
    const send = res.json.bind(res);
    res.json = (body: unknown) => {
      // req.route is the matched route as Nest registered it; undefined when Express or Nest answered before any
      // route ran: an unknown route, malformed JSON, a body too large.
      const key = req.route ? `${req.method} ${String(req.route.path)}` : null;
      if (key !== null && OUTSIDE_THE_CONTRACT.has(key)) return send(body);
      const problems = problemsOf(key, res.statusCode, body);
      if (problems.length === 0) return send(body);
      const violation = { code: 'CONTRACT_VIOLATION', route: key ?? `${req.method} ${req.path}`, status: res.statusCode, problems, body };
      console.error('API contract violation (D-124):', JSON.stringify(violation, null, 2));
      return res.status(500) && send(violation);
    };
    next();
  });
}

function problemsOf(key: string | null, status: number, body: unknown): string[] {
  if (key === null) return unroutedProblems(status, body);
  const route = CONTRACT.get(key);
  if (!route) return [`${key} is not in @selfprint/api-contract: add it to routes.ts, or to OUTSIDE_THE_CONTRACT with a reason`];
  return contractProblems(route, status, body);
}
