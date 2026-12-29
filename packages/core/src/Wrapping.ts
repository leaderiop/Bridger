// What wraps a service on its way to whoever uses it, and in which order (references/core BEH-BR-151, 260, 261 and 262).
import type { Context } from "effect"
import type { Consumer, Interception, MandatoryInterception, MandatoryInterceptions, Wrapper } from "./Interception.js"
import { refOf } from "./Principal.js"
import type { Realm } from "./Realm.js"
import { nameOf, type Owner, type Registration } from "./Registration.js"
import type { Registry } from "./Resolver.js"

/** The services that they wrap, each once. */
export const serviceIdsOf = (mandatory: MandatoryInterceptions): ReadonlyArray<string> => [...new Set(mandatory.map(({ key }) => key.key))].sort()

type Mandatory = Pick<Registry, "mandatory">
type Ordinary = { readonly source: "realm" | "install" | "inherited"; readonly interception: Interception<unknown> }
type Layer = Ordinary | { readonly source: "mandatory"; readonly interception: MandatoryInterception<unknown> }

const ordinaryOf = ({ intercept, realm }: Registration): ReadonlyArray<Ordinary> => [
  ...realm.interceptors.map((interception) => ({ source: "realm" as const, interception })), ...intercept.list.map((interception) => ({ source: intercept.source, interception }))
]
/** Those that reach a plugin which asks on `realm`: one that asks on another than its own is held to both. */
const mandatoryOf = ({ mandatory }: Mandatory, { policy, realm: own }: Registration, realm: Realm): MandatoryInterceptions =>
  [...policy.mandatory, ...own.mandatory, ...(realm === own ? [] : realm.mandatory), ...mandatory]
/** All that may wrap a service for `r`, the innermost first. */
export const interceptionsOf = (registry: Mandatory, r: Registration): ReadonlyArray<Layer> => [...ordinaryOf(r), ...mandatoryOf(registry, r, r.realm).map((interception) => ({ source: "mandatory" as const, interception }))]

const isFor = <S, For>(wrapper: Wrapper<unknown, For>, { key }: Context.Key<unknown, S>): wrapper is Wrapper<S, For> => wrapper.key.key === key
const wrapped = <S, For>(all: ReadonlyArray<Wrapper<unknown, For>>, consumer: For, key: Context.Key<unknown, S>, service: S): S =>
  all.reduce<S>((inner, wrapper) => isFor(wrapper, key) ? wrapper.wrap(inner, consumer) : inner, service)
const consumerOf = ({ running }: Owner): Consumer => ({ kind: "plugin", principal: refOf(running.principal) })

/** Gives a service as somebody is to have it. Throws what a `wrap` throws. */
export type Deliver = <S>(key: Context.Key<unknown, S>, service: S) => S
/** To a plugin that requires it, or lists it as optional. */
export const toPlugin = (registry: Mandatory, owner: Owner): Deliver => (key, service) => {
  const { registration: r } = owner
  return wrapped(mandatoryOf(registry, r, r.realm), consumerOf(owner), key, wrapped(ordinaryOf(r).map(({ interception }) => interception), nameOf(r), key, service))
}
/** To whoever asks the host itself on `realm`: only what is mandatory reaches them. `caller` is the plugin whose code asks, if one does. */
export const toCaller = (registry: Mandatory, caller: Owner | undefined, realm: Realm): Deliver => (key, service) => caller
  ? wrapped(mandatoryOf(registry, caller.registration, realm), consumerOf(caller), key, service)
  : wrapped([...realm.mandatory, ...registry.mandatory].filter(({ appliesTo }) => appliesTo !== "plugins"), { kind: "application", realm: realm.id }, key, service)
