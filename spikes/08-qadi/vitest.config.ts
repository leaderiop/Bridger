// Optional: `npx vitest run --config 08-qadi/vitest.config.ts`. The root config (resolve.dedupe effect) already
// yields ONE effect copy; this alias is belt and braces for @qadi/audit -> @qadi/core (lib/) -> effect.
import { defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"
const effect = fileURLToPath(new URL("../node_modules/effect", import.meta.url))
export default defineConfig({
  test: { include: ["**/*.spike.test.ts"], root: fileURLToPath(new URL(".", import.meta.url)), testTimeout: 30_000 },
  resolve: {
    dedupe: ["effect"],
    alias: [
      { find: /^effect\/(.*)$/, replacement: `${effect}/dist/$1.js` },
      { find: "@qadi/core", replacement: "/Users/mohammadalmechkor/Projects/Perso/qadi/packages/core/src/index.ts" }
    ]
  }
})
