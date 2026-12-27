// The guest side of `@bridger/process` (remote BEH-RM-074): bundled with the partner's entry into the one module the host sends.
import { Effect, Queue } from "effect"
import type { WireSide } from "./handshake.js"
import { serveEntry } from "./guest-session.js"
import type { GuestPort } from "./process-adapter.js"
import type { GuestEntry } from "./sdk.js"

export const serveProcess = (entry: GuestEntry, options: { readonly schemas?: WireSide["schemas"] } = {}) => (port: GuestPort): Promise<unknown> => Effect.runPromise(Effect.gen(function* () {
  const inbox = yield* Queue.unbounded<string>()
  port.receive((f) => { Queue.offerUnsafe(inbox, f) })
  return yield* serveEntry({ send: (f) => Effect.sync(() => { port.send(f) }), receive: Queue.take(inbox) }, entry, options)
}))
