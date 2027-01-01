// What wraps a service on its way to whoever uses it, and in which order (references/core BEH-BR-151, 260, 261 and 262).
import { Context, Deferred, Effect, Stream } from "effect"
import { Annotation, Annotations, CurrentAnnotations } from "./Annotations.js"
import { ServiceEnded } from "./Errors.js"
import { fitOf, type Asked, type Fit } from "./Fit.js"
import type { Consumer, Interception, Interceptions, MandatoryInterception, MandatoryInterceptions, Wrapper } from "./Interception.js"
import { copyable, isService, runningAs, viewOf, type AnyStream, type Work } from "./internal/members.js"
import type { Keys } from "./Plugin.js"
import { refOf } from "./Principal.js"
import type { Realm } from "./Realm.js"
import { nameOf, type Owner, type Provider, type Registration } from "./Registration.js"
import type { Registry } from "./Resolver.js"

/** The services that they wrap, each once. */
export const serviceIdsOf = (interceptions: MandatoryInterceptions | Interceptions): ReadonlyArray<string> => [...new Set(interceptions.map(({ key }) => key.key))].sort()

type Wrappers = Pick<Registry, "interceptions" | "mandatoryInterceptions">
type Ordinary = { readonly source: "host" | "realm" | "install" | "inherited"; readonly interception: Interception<unknown> }
type Layer = Ordinary | { readonly source: "mandatory"; readonly interception: MandatoryInterception<unknown> }

const ordinaryOf = (host: Pick<Wrappers, "interceptions">, { interceptions: own, realm }: Registration): ReadonlyArray<Ordinary> => [
  ...host.interceptions.map((interception) => ({ source: "host" as const, interception })), ...realm.interceptions.map((interception) => ({ source: "realm" as const, interception })), ...own.list.map((interception) => ({ source: own.source, interception }))
]
/** Those that reach a plugin which asks on `realm`: one that asks on another than its own is held to both. */
const mandatoryOf = ({ mandatoryInterceptions }: Pick<Wrappers, "mandatoryInterceptions">, { policy, realm: own }: Registration, realm: Realm): MandatoryInterceptions =>
  [...policy.mandatoryInterceptions, ...own.mandatoryInterceptions, ...(realm === own ? [] : realm.mandatoryInterceptions), ...mandatoryInterceptions]
/** All that may wrap a service for `r`, the innermost first. */
export const interceptionsOf = (registry: Wrappers, r: Registration): ReadonlyArray<Layer> => [...ordinaryOf(registry, r), ...mandatoryOf(registry, r, r.realm).map((interception) => ({ source: "mandatory" as const, interception }))]

const isFor = <S, For>(wrapper: Wrapper<unknown, For>, { key }: Context.Key<unknown, S>): wrapper is Wrapper<S, For> => wrapper.key.key === key
const wrapped = <S, For>(all: ReadonlyArray<Wrapper<unknown, For>>, consumer: For, key: Context.Key<unknown, S>, service: S): S =>
  all.reduce<S>((inner, wrapper) => isFor(wrapper, key) ? wrapper.wrap(copyable(inner), consumer) : inner, service)
const consumerOf = ({ running }: Owner): Consumer => ({ kind: "plugin", principal: refOf(running.principal) })

/**
 * What a plugin provides, as everybody gets it, itself aside: while a method runs, `Annotation.Via` names the plugin whose code that is (BEH-BR-282), and once the plugin has ended it is a defect. On
 * whose behalf it runs stays as it was. A stream is held to the same each time that it is run, and so are members that stand together under one name. What else a method
 * returns is not looked into, and neither is a service that is a plain value.
 */
export const offered = ({ running }: Pick<Owner, "running">, provides: Keys, services: Context.Context<never>): Context.Context<never> => {
  const { revision: _, ...provider } = refOf(running.principal), named = (run: Work) => Annotation.add(Annotation.Via, [provider])(run)
  // Its resources are closed by then: whoever still calls it has kept it for longer than the call or the scope that it was given for.
  const isEnded = () => Deferred.isDoneUnsafe(running.ended)
  const marked = <S>(serviceId: string, service: S): S => {
    if (!isService(service)) return service
    const ended = { serviceId, provider: { id: provider.id, realm: provider.realm } }, guarded = (run: Work): Work => Effect.suspend(() => isEnded() ? Effect.die(new ServiceEnded(ended)) : named(run))
    const streaming = (stream: AnyStream): AnyStream => Stream.suspend(() => isEnded() ? Stream.die(new ServiceEnded(ended))
      : Stream.updateService(stream, CurrentAnnotations, (bag) => Annotations.add(bag, Annotation.Via, [provider])))
    const shown = <X>(of: X): X => viewOf(of, {
      method: (_name, method) => (args) => {
        if (isEnded()) throw new ServiceEnded(ended)
        const made = Reflect.apply(method, of, args)
        if (Stream.isStream(made)) return streaming(made)
        return Effect.isEffect(made) ? runningAs(made, guarded(made)) : made
      },
      work: guarded, stream: streaming, group: shown
    })
    return shown(service)
  }
  return Context.merge(services, Context.mergeAll(...provides.map((key) => Context.make(key, marked(key.key, Context.getUnsafe(services, key))))))
}

/** Each of `keys`, and after it that of each wrapper whose `wrap` would be given the service. */
const askedOf = (all: ReadonlyArray<Wrapper<unknown, never>>, keys: Keys): ReadonlyArray<Asked> =>
  keys.flatMap((key) => [{ key, by: "consumer" as const }, ...all.flatMap((wrapper) => isFor(wrapper, key) ? [{ key: wrapper.key, by: "interception" as const }] : [])])
/** Who gets services, and everything that wraps those for them. `wrap` throws what one of these throws. */
export interface Recipient {
  readonly consumer: Consumer
  /** Whether they can use what `from` provides: it has to do for each of `keys`, which all ask for that one service, and for everything that would wrap it. */
  readonly fitOf: (keys: Keys, from: Provider) => Fit
  readonly wrap: <S>(key: Context.Key<unknown, S>, service: S) => S
}
/** A plugin that requires a service, or lists it as optional. */
export const toPlugin = (registry: Wrappers, owner: Owner): Recipient => {
  const { registration: r } = owner, consumer = consumerOf(owner), ordinary = ordinaryOf(registry, r).map(({ interception }) => interception), mandatory = mandatoryOf(registry, r, r.realm)
  return { consumer, fitOf: (keys, { key }) => fitOf(askedOf([...ordinary, ...mandatory], keys), key), wrap: (key, service) => wrapped(mandatory, consumer, key, wrapped(ordinary, nameOf(r), key, service)) }
}
/** Whoever asks the host itself on `realm`: only what is mandatory reaches them. `caller` is the plugin whose code asks, if one does. */
export const toCaller = (registry: Wrappers, caller: Owner | undefined, realm: Realm): Recipient => {
  const consumer: Consumer = caller ? consumerOf(caller) : { kind: "application", realm: realm.id }
  const mandatory = caller ? mandatoryOf(registry, caller.registration, realm) : [...realm.mandatoryInterceptions, ...registry.mandatoryInterceptions].filter(({ appliesTo }) => appliesTo !== "plugins")
  return { consumer, fitOf: (keys, { key }) => fitOf(askedOf(mandatory, keys), key), wrap: (key, service) => wrapped(mandatory, consumer, key, service) }
}
