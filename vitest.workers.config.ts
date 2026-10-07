import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      // Test-only stub for the EMBEDDING_SERVICE service binding
      // (wrangler.toml -> service "embedding-api"). Runtime ledger tests
      // never call it; miniflare just needs the service to exist at
      // startup. Production wiring is unchanged.
      miniflare: {
        // Forward the golden opt-in flag (default empty = goldens skip).
        // Never set to "1" in CI or commits.
        vars: { AI_GOLDEN_LIVE: process.env.AI_GOLDEN_LIVE ?? "" },
        workers: [
          {
            name: "embedding-api",
            modules: true,
            script:
              "export const EmbeddingService = { async embedText(text) { return { embedding: new Array(1536).fill(0) }; } };" +
              "export default { async fetch() { return new Response('embedding-api stub'); } };",
          },
        ],
      },
    }),
  ],
  test: {
    include: ["tests/runtime/**/*.test.ts"],
    pool: "cloudflare-pool",
  },
});
