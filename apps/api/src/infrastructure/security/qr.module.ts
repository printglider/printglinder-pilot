import { Global, Module } from '@nestjs/common';
import { createKeyring } from '@selfprint/qr-token';
import { ENV, type Env } from '../../config/env.js';

export const QR_KEYRING = Symbol('QR_KEYRING');

@Global()
@Module({
  providers: [
    {
      provide: QR_KEYRING,
      inject: [ENV],
      useFactory: (env: Env) =>
        createKeyring(
          env.QR_KEYRING.currentKid,
          Object.fromEntries(Object.entries(env.QR_KEYRING.keys).map(([kid, key]) => [Number(kid), key])),
        ),
    },
  ],
  exports: [QR_KEYRING],
})
export class QrModule {}
