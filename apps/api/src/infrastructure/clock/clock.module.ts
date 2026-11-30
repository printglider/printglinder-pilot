import { Global, Module } from '@nestjs/common';

/** Injected instead of calling `new Date()` directly, so tests can freeze or move time (D-064). */
export interface Clock {
  now(): Date;
}

export const CLOCK = Symbol('CLOCK');

@Global()
@Module({
  providers: [{ provide: CLOCK, useValue: { now: () => new Date() } satisfies Clock }],
  exports: [CLOCK],
})
export class ClockModule {}
