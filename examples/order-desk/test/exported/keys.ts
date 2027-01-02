// Only compiled: what a package of plugins exports, each kind once. It is here and not in `packages/core`, as the compiler says TS2742 only of another package.
// These are what the plugins of `plugins.ts` need, in a file of its own as in any package.
import { Broker, Contract, ContributionRegistry, Event, Extensible, Generation, Manifest, Proposals, Realm } from "@bridger/core"
import { Context, Effect, Schema } from "effect"

export class Carrier extends Context.Service<Carrier, { readonly quote: (n: number) => Effect.Effect<number> }>()("test/Carrier@1") {}
export const CarrierV1 = Contract.make(Carrier, { version: "1.0.0", methods: { quote: Contract.method({ payload: Schema.Number, success: Schema.Number }) } })
const Judgement = Proposals.Answer({ no: { n: Schema.Number } })
export class Judge extends Context.Service<Judge, { readonly judge: (x: { readonly n: number }) => Effect.Effect<typeof Judgement.Type> }>()("test/Judge@1") {}
export const JudgeV1 = Contract.proposal(Judge, { version: "1.0.0", methods: { judge: Contract.method({ payload: Schema.Struct({ n: Schema.Number }), success: Judgement }) } })

export const Carriers = ContributionRegistry.pointOf(CarrierV1)
export const Judges = ContributionRegistry.pointOf(JudgeV1)
export const Pages = ContributionRegistry.point("test/pages@1", { version: "1.0.0", entry: Schema.String })
export const Extension = Extensible.pointOf(CarrierV1)
export const Said = Event.emit<string>("test/said")

export const registry = ContributionRegistry.make<string>({ name: "test" })
export const broker = Broker.make(Carriers, { unavailable: () => Effect.die("nobody"), select: () => Effect.succeedNone })
export const generation = Generation
export const manifest = Manifest
export const family = Realm.family
