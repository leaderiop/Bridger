import { defineConfig } from "vitest/config"
export default defineConfig({
  test: { include: ["**/*.spike.test.ts"], testTimeout: 30_000, hookTimeout: 30_000 },
  resolve: { dedupe: ["effect"] }
})
