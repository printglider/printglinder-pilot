import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { ENV, type Env } from './config/env.js';

// rawBody: payment webhooks are verified against the exact bytes received (D-103).
const app = configureApp(await NestFactory.create(AppModule, { rawBody: true }));
const env = app.get<Env>(ENV);
await app.listen(env.PORT);
console.log(`API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
