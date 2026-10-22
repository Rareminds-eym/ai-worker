import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    watch: false,
    passWithNoTests: true,
    exclude: ["**/node_modules/**", "tests/runtime/**"],
    isolate: true,
  },
});
