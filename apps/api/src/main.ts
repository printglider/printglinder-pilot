import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { ENV, type Env } from './config/env.js';

const app = configureApp(await NestFactory.create(AppModule));
const env = app.get<Env>(ENV);
await app.listen(env.PORT);
console.log(`API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
