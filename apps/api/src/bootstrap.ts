import type { INestApplication } from '@nestjs/common';
import { DomainErrorFilter } from './common/http/domain-error.filter.js';
import { ENV, type Env } from './config/env.js';

/** Global HTTP setup shared by main.ts and the e2e tests, so tests run the same app as production. */
export function configureApp(app: INestApplication): INestApplication {
  const env = app.get<Env>(ENV);
  // The frontends live on other origins (Vercel, or localhost:3001/3002 in development) and call the API
  // from the browser. Exact origins only; auth is a Bearer header, so no cookies cross domains (D-070, D-076).
  app.enableCors({
    origin: env.CORS_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    credentials: false,
    maxAge: 600,
  });
  app.useGlobalFilters(new DomainErrorFilter());
  app.enableShutdownHooks();
  return app;
}
