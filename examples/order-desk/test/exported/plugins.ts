// Every kind of definition that a package exports. Without a path of the package to the module of a type, the compiler says TS2742.
import { Bridger, Plugin } from "@bridger/core"
import { Effect } from "effect"
import { Carrier, Carriers, CarrierV1, Extension, Judges, JudgeV1, Pages, Said } from "./keys.ts"

const nothing = () => Effect.void
export const plain = Plugin.define({ id: "test/plain" }, nothing)
export const host = Plugin.define({ id: "test/host", requires: [Bridger.Host, Bridger.Events], emits: [Said] }, nothing)
export const service = Plugin.define({ id: "test/service", requires: [Carrier] }, nothing)
export const contract = Plugin.define({ id: "test/contract", requires: [CarrierV1] }, nothing)
export const provider = Plugin.define({ id: "test/provider", provides: { carrier: CarrierV1 } }, () => Effect.succeed({ carrier: { quote: Effect.succeed } }))
export const point = Plugin.define({ id: "test/point", requires: [Pages], declares: { contributions: [Pages.contribution({ id: "page" })] }, meta: { version: "1.0.0" } }, nothing)
export const optional = Plugin.define({ id: "test/optional", optional: [Pages] }, nothing)
export const implementation = Plugin.define({ id: "test/implementation", requires: [Carriers] }, nothing)
export const extension = Plugin.define({ id: "test/extension", requires: [Extension] }, nothing)
export const owner = Plugin.define({ id: "test/owner", provides: { pages: Pages } }, () => Effect.map(Pages.make(), (pages) => ({ pages })))
export const proposal = Plugin.define({ id: "test/proposal", requires: [JudgeV1] }, nothing)
export const proposals = Plugin.define({ id: "test/proposals", requires: [Judges] }, nothing)
