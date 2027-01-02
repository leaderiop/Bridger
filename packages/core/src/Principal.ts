// On whose behalf code runs, as only the host can say (references/core behaviour 28, BEH-BR-257 to 259; ADR-BR-043).
import { Brand, Effect, Option, Predicate } from "effect"
import { NoPluginPrincipal, PrincipalForged, PrincipalRetired } from "./Errors.js"
import { CalledIn } from "./internal/calledIn.js"
import { only } from "./internal/only.js"
import { Carried, type PluginPrincipal } from "./internal/principal.js"
import { mayAct, nameOf, type Owner, type Registration } from "./Registration.js"
import { DEFAULT, type PrincipalRef } from "./Snapshot.js"

export type { PluginPrincipal } from "./internal/principal.js"

const branded = Brand.nominal<Brand.Brand<"@bridger/core/PluginPrincipal">>()({})
/** What a record and a request say of it. It is nobody's identity: that is the object itself. */
export const refOf = ({ digest, id, realm, revision, version }: PrincipalRef): PrincipalRef => ({ id, realm, ...only("version", version), ...only("digest", digest), revision })
/** That of a run which starts to build. `revision` is the one of the snapshot that first showed it `starting`. */
export const principalFor = (r: Pick<Registration, "def" | "realm">, revision: number): PluginPrincipal => Object.freeze({ ...refOf({ ...nameOf(r), ...r.def.meta, revision }), ...branded })

/** All that a host has given out, with the run that each stands for. */
const minted = new WeakMap<object, Owner>()
/** From here on the principal of the run is one. */
export const mint = (owner: Owner) => { minted.set(owner.running.principal, owner) }

const claimedBy = (carried: unknown): unknown => Option.isOption(carried) ? Option.getOrUndefined(carried) : carried
/** Never taken for "no plugin": the application's own code may do more than any plugin (INV-BR-035). */
export const forged = (claimed: unknown) => {
  const error = new PrincipalForged({ id: Predicate.hasProperty(claimed, "id") ? String(claimed.id) : "unknown" })
  return Effect.andThen(Effect.logError(`Bridger: ${error.message}`), Effect.die(error))
}
/** The run that a principal stands for, which may be over. */
export const ownerOf = (claimed: unknown): Effect.Effect<Owner> => {
  const owner = Predicate.isObject(claimed) ? minted.get(claimed) : undefined
  return owner ? Effect.succeed(owner) : forged(claimed)
}
/** The run on whose behalf the fiber runs, which may be over. Nothing for the application's own code. */
export const callingOwner: Effect.Effect<Owner | undefined> = Effect.flatMap(Carried, (carried) => {
  const claimed = claimedBy(carried)
  return claimed === undefined ? Effect.undefined : ownerOf(claimed)
})
/** The realm that a call is about: the one whose handle it was made on, or else that of the plugin on whose behalf the fiber runs. */
export const callingRealm: Effect.Effect<string> = Effect.zipWith(callingOwner, CalledIn, (owner, named) => named ?? owner?.registration.realm.id ?? DEFAULT)
/** Nobody acts for a run that is over. */
export const acting = (owner: Owner): Effect.Effect<Owner> => mayAct(owner) ? Effect.succeed(owner) : Effect.die(new PrincipalRetired({ id: owner.running.principal.id }))
/** The same as `callingOwner`, for what is done and not only read. */
export const actingOwner: Effect.Effect<Owner | undefined> = Effect.flatMap(callingOwner, (owner) => owner ? acting(owner) : Effect.undefined)

/**
 * The plugin on whose behalf the fiber runs. A build, a finalizer, a listener and whatever else the host runs for a plugin has that
 * plugin's; a method of a service has that of whoever calls it; the application's own code has none.
 *
 * It tells who acts, in a program whose plugins are all trusted. It keeps nobody from anything: code in one process can reach what it can import.
 */
export const CurrentPlugin: {
  readonly get: Effect.Effect<Option.Option<PluginPrincipal>>
  readonly require: Effect.Effect<PluginPrincipal, NoPluginPrincipal>
} = {
  get: Effect.map(callingOwner, (owner) => Option.map(Option.fromUndefinedOr(owner), ({ running }) => running.principal)),
  require: Effect.flatMap(callingOwner, (owner) => owner ? Effect.succeed(owner.running.principal) : Effect.fail(new NoPluginPrincipal()))
}
/**
 * The realm that a call is about: for a service that serves several tenants, the one to keep apart by. It is the one on whose handle the call was made, "acme" for what runs in
 * `acme.use(Orders, …)`, whoever makes it; or else that of the plugin on whose behalf the fiber runs. Without realms it is "default".
 *
 * A service from `lease` of a handle is called later and by itself, so the handle says nothing of that call: use it with `use` where the realm counts.
 */
export const CurrentRealm: { readonly get: Effect.Effect<string> } = { get: callingRealm }
/** Runs `effect` for the plugin itself, whoever has called it. */
export const actingAs = (owner: Owner) => <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.andThen(acting(owner), effect.pipe(Effect.provideService(Carried, Option.some(owner.running.principal)), Effect.provideService(CalledIn, undefined)))
