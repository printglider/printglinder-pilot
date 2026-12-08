import type { INestApplication } from '@nestjs/common';
import { routes } from '@selfprint/api-contract';
import { ApiErrorFilter } from './common/http/api-error.filter.js';
import { DomainErrorFilter } from './common/http/domain-error.filter.js';
import { ENV, type Env } from './config/env.js';

/** The methods the frontends use, from the contract: a new PATCH or DELETE route cannot be blocked by CORS (D-124). */
export const CORS_METHODS = [...new Set(Object.values(routes).map((route) => route.method))];

/** Global HTTP setup shared by main.ts and the e2e tests, so tests run the same app as production. */
export function configureApp(app: INestApplication): INestApplication {
  const env = app.get<Env>(ENV);
  // The frontends live on other origins (Vercel, or localhost:3001/3002 in development) and call the API
  // from the browser. Exact origins only; auth is a Bearer header, so no cookies cross domains (D-070, D-076).
  app.enableCors({
    origin: env.CORS_ORIGINS,
    methods: CORS_METHODS,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    credentials: false,
    maxAge: 600,
  });
  // Every error leaves with a `code` (D-123). The catch-all filter goes first so the specific one wins.
  app.useGlobalFilters(new ApiErrorFilter(), new DomainErrorFilter());
  app.enableShutdownHooks();
  return app;
}
