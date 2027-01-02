// Two that do the same work. Which one a shop gets is for the broker to say, in desk.ts.
import { Plugin } from "@bridger/core"
import { Effect } from "effect"
import { Carriers, CarrierV1, type Destination } from "../contracts.ts"
import { digestOf } from "../digest.ts"

const digest = await digestOf(import.meta.url)
const carrier = (name: string, baseCents: Readonly<Record<Destination, number>>) => Plugin.define({
  id: `desk/${name}`,
  requires: [Carriers],
  meta: { version: "1.0.0", digest }
}, () => Effect.flatMap(Carriers, (carriers) => carriers.add(name, {
  quote: ({ destination, pieces }) => Effect.succeed({ carrier: name, cents: baseCents[destination] + 50 * pieces })
}, { implements: CarrierV1 })))

export const post = carrier("post", { home: 400, abroad: 1500 })
export const courier = carrier("courier", { home: 900, abroad: 1200 })
