import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["packages/*/test/**/*.test.ts", "scripts/*.test.ts"],
    // NFR-BR-003
    coverage: { include: ["packages/*/src/**"], thresholds: { lines: 95, branches: 95 } }
  }
})
