import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/** Offline runtime verification: no remote bindings or paid inference. */
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.ledger-test.toml' } })],
  test: { include: ['tests/runtime/**/*.test.ts'], pool: 'cloudflare-pool' },
});
