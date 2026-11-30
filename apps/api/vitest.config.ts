import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Vitest's default transformer (esbuild) does not emit decorator metadata, which Nest's DI needs.
  plugins: [swc.vite({ jsc: { transform: { legacyDecorator: true, decoratorMetadata: true } } })],
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
