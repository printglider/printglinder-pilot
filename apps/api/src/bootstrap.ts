import type { INestApplication } from '@nestjs/common';
import { DomainErrorFilter } from './common/http/domain-error.filter.js';

/** Global HTTP setup shared by main.ts and the e2e tests, so tests run the same app as production. */
export function configureApp(app: INestApplication): INestApplication {
  app.useGlobalFilters(new DomainErrorFilter());
  app.enableShutdownHooks();
  return app;
}
