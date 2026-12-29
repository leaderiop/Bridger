// An ordinary plugin, as a module author ships it: public exports only.
import { Plugin } from "@bridger/core"
import { Context, Effect, Layer } from "effect"

export class Db extends Context.Service<Db, { readonly insert: (row: string) => Effect.Effect<number> }>()("app/Db") {}
export class Invoices extends Context.Service<Invoices, { readonly post: (customer: string) => Effect.Effect<string> }>()("app/Invoices") {}
export const invoices = Plugin.fromLayer({
  id: "invoices", requires: [Db], provides: [Invoices], meta: { version: "1.2.0" },
  build: Layer.effect(Invoices, Effect.gen(function* () {
    const db = yield* Db
    return { post: (customer) => Effect.map(db.insert(customer), (n) => `INV-${n}`) }
  }))
})
