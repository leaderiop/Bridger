// Run qadi's OWN core tests against the spikes' effect (read-only on qadi):
//   npx vitest run --config 08-qadi/qadi-core-on-spikes-effect.config.ts
import { defineConfig } from "vitest/config"
const S = "/Users/mohammadalmechkor/Projects/Perso/Bridger/spikes/node_modules"
export default defineConfig({
  root: "/Users/mohammadalmechkor/Projects/Perso/qadi/packages/core",
  server: { fs: { strict: false } },
  test: { include: ["test/**/*.test.ts"], reporters: ["dot"] },
  resolve: {
    dedupe: ["effect", "@effect/vitest"],
    alias: [
      { find: /^effect$/, replacement: `${S}/effect/dist/index.js` },
      { find: /^effect\/(.*)$/, replacement: `${S}/effect/dist/$1.js` },
      { find: /^@effect\/vitest$/, replacement: `${S}/@effect/vitest/dist/index.js` }
    ]
  }
})
