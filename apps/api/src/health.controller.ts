import { Controller, Get } from '@nestjs/common';

/** Liveness probe for ECS/ALB: answers if the process is up. Does not touch the database on purpose. */
@Controller('health')
export class HealthController {
  @Get()
  check(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
