import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    // noir_wasm compilation is slow; give integration tests more time
    testTimeout: 30_000,
    // Run test files sequentially to avoid temp-dir collisions in noir
    pool: "forks",
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts", "src/fixtures/**"],
      reporter: ["text", "lcov"],
    },
  },
});
