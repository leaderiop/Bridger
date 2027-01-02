import { Plugin } from "@bridger/core"
import { Effect, Schema } from "effect"
import { Mailer } from "../contracts.ts"
import { digestOf } from "../digest.ts"

/** Sends nothing: it writes to the log what a real one would send. */
export const mailer = Plugin.define({
  id: "desk/mailer",
  provides: { mailer: Mailer },
  config: Schema.Struct({ from: Schema.String, signature: Schema.String }),
  volatile: ["signature"], // a new `from` starts it anew
  meta: { version: "1.0.0", digest: await digestOf(import.meta.url) }
}, ({ config: { from }, current }) => Effect.succeed({
  mailer: { send: (to, text) => Effect.flatMap(current, ({ signature }) => Effect.logInfo(`mail from ${from} to ${to}: ${text}. ${signature}`)) }
}))
