// Seeing the members of a service, and standing in front of them, whatever kind of object it is (references/core BEH-BR-275, 276 and 282).
import { Effect, Exit, Predicate, Stream } from "effect"

/** An effect of which nothing more is known. What it needs is for whoever runs it. */
export type Work = Effect.Effect<unknown, unknown, unknown>
export type AnyStream = Stream.Stream<unknown, unknown, unknown>
export type Method = (...args: ReadonlyArray<unknown>) => unknown
export const isMethod = (value: unknown): value is Method => typeof value === "function"
/** An effect that is no function: a key of `Context` is both, and somebody who gets one wants the key. */
const isWork = (value: unknown): value is Work => typeof value === "object" && Effect.isEffect(value)
/** A method, and no key of `Context`, which is a function too. */
const isCallable = (value: unknown): value is Method => isMethod(value) && !Effect.isEffect(value)
/** A member that cannot be read has no value yet. */
export const read = (from: object, name: PropertyKey): unknown => { try { return Reflect.get(from, name) } catch { return undefined } }

/** Each view, and what it is one of. */
const views = new WeakMap<object, object>()
/** What the provider wrote, whatever stands in front of it. */
const shownBy = (value: object): object => { const target = views.get(value); return target ? shownBy(target) : value }

const chainOf = (service: object): ReadonlyArray<object> => {
  const chain: Array<object> = []
  for (let x: object | null = service; x !== null && x !== Object.prototype; x = Reflect.getPrototypeOf(x)) chain.push(x)
  return chain
}
/** What a service has, by name: its own and what its classes give it, private to nobody but a symbol. A service that is a function, or no object at all, has none. */
export const membersOf = (service: unknown): ReadonlySet<string> => new Set(!Predicate.isObjectOrArray(service) ? [] : chainOf(service).flatMap((x) => Object.getOwnPropertyNames(x)).filter((name) => name !== "constructor"))
/** Each of them with its value now. */
export const entriesOf = (service: unknown): ReadonlyArray<readonly [name: string, member: unknown]> => Predicate.isObjectOrArray(service) ? [...membersOf(service)].map((name) => [name, read(service, name)] as const) : []
/** Several members under one name, as in `{ orders: { list, get } }`: an object literal of which each part does something. One that also holds a value is that value's, and may be written to. */
export const isGroup = (value: unknown): value is object => Predicate.isObjectOrArray(value) && Reflect.getPrototypeOf(shownBy(value)) === Object.prototype
  && Object.keys(value).length > 0 && Object.keys(value).every((name) => { const part = read(value, name); return isMethod(part) || isWork(part) || Stream.isStream(part) })
/** What the library gives its own values, such as a `Ref`: they do nothing by themselves. */
const isOfValues = (name: string): boolean => name === "pipe" || name === "toJSON" || name === "toString" || name.startsWith("~effect/")
/** How somebody who stands in front of the members gets at this one. "closed" is an object with methods that is no group, so that they do not. */
export const standingOf = (member: unknown): "work" | "group" | "closed" | "value" => {
  if (isCallable(member) || isWork(member) || Stream.isStream(member)) return "work"
  if (isGroup(member)) return "group"
  if (!Predicate.isObjectOrArray(member) || !isService(member)) return "value"
  return entriesOf(member).some(([name, part]) => !isOfValues(name) && (isMethod(part) || isWork(part) || Stream.isStream(part) || isGroup(part))) ? "closed" : "value"
}
const GIVES = Symbol("@bridger/core/gives")
/** Marks a method that does nothing itself, and gives something of which the members with these names count as the service's own. */
export const giving = <F extends (...args: never) => object>(names: Readonly<Record<string, true>>, method: F): F => Object.assign(method, { [GIVES]: Object.keys(names) })
export const isGiving = (member: unknown): boolean => isMethod(member) && GIVES in member
/** The names under which a part of the member can be granted: those of a group, or of what the method gives. */
const partsOf = (member: unknown): ReadonlyArray<string> => {
  if (isGroup(member)) return Object.keys(member)
  const names = isGiving(member) && isMethod(member) ? read(member, GIVES) : undefined
  return Array.isArray(names) ? names.filter((name) => typeof name === "string") : []
}
/** What a grant of the service can name: its members, and "orders.list" for a part of one. */
export const grantableOf = (service: unknown): ReadonlySet<string> => new Set(!Predicate.isObjectOrArray(service) ? [] : [...membersOf(service)].flatMap((name) => [name, ...partsOf(read(service, name)).map((part) => `${name}.${part}`)]))
/** Whether anything of it can be called or run. What the language itself has, such as a list or a map, is a value and no service: some of it would not work through a view. */
export const isService = (value: unknown): boolean => isMethod(value) || (Predicate.isObjectOrArray(value) && !Effect.isEffect(value) && Object.prototype.toString.call(value) === "[object Object]"
  && [...membersOf(value)].some((name) => { const member = read(value, name); return isMethod(member) || isWork(member) || Stream.isStream(member) || isGroup(member) }))
/** Those of them that can be called. */
export const methodsOf = (service: object): ReadonlyMap<string, Method> => new Map([...membersOf(service)].flatMap((name) => {
  const member = read(service, name)
  return isCallable(member) ? [[name, member] as const] : []
}))
/** Those that do work: a method, or a member that is itself an effect. */
export const extendableOf = (service: unknown): ReadonlySet<string> => new Set(!Predicate.isObjectOrArray(service) ? [] : [...membersOf(service)].filter((name) => { const member = read(service, name); return isCallable(member) || isWork(member) }))

/** `method` in every respect, but that a call goes through `call`. */
const calledBy = (method: Method, call: (args: ReadonlyArray<unknown>) => unknown): Method => new Proxy(method, { apply: (_method, _self, args: ReadonlyArray<unknown>) => call(args) })

const RUNS = Object.freeze(["args", "evaluate", "identifier", "successCont", "failureCont", "ensureCont"].map((x) => `~effect/Effect/${x}`))
/** What the effects of the library itself have, and nobody would miss. */
const PLAIN = new Set(chainOf(Effect.suspend(() => Effect.void)).flatMap((x) => Reflect.ownKeys(x))), plain = new WeakMap<object, boolean>()
const isPlain = (effect: object): boolean => {
  const kind = Reflect.getPrototypeOf(effect)
  if (kind === null) return false
  const known = plain.get(kind) ?? chainOf(kind).every((x) => Reflect.ownKeys(x).every((name) => PLAIN.has(name)))
  plain.set(kind, known)
  return known
}
/** `run`, in the form of `effect`: one can be more than an effect, such as a statement that can also be a part of another, or an error. */
export const runningAs = (effect: Work, run: Work): Work => {
  // An `Exit` is read by those who combine it, and not run.
  if (Exit.isExit(effect) || isPlain(effect)) return run
  const ways = Effect.suspend(() => run), form: unknown = Object.create(effect, Object.fromEntries(RUNS.map((name) => [name, { value: read(ways, name) }])))
  return isWork(form) ? form : run
}

/** Stands in front of a member. What it leaves alone it returns. */
export interface Around {
  readonly method: (name: string, method: Method) => (args: ReadonlyArray<unknown>) => unknown
  /** One that is itself an effect. */
  readonly work?: (work: Work, name: string) => Work
  readonly stream?: (stream: AnyStream, name: string) => AnyStream
  /** Several under one name. */
  readonly group?: (group: object, name: string) => object
}
const isLike = <S>(service: S, view: unknown): view is S => typeof view === typeof service
/**
 * `service` for all who use it, down to its class and its symbols, but that its methods and effects go through `around`. It keeps
 * no state of its own, and its methods run on the service itself: they do not come here for each other. A service that is itself a
 * function is a method named "", and what else it has is left alone. A copy, such as `{ ...service }`, has all of it: also what
 * its classes give it, which a copy of the service itself would leave out. Nobody can change the service through it, as it is that of all who
 * use it, but where its class has a setter for that.
 */
export const viewOf = <S>(service: S, { group, method: around, stream, work }: Around): S => {
  if (isCallable(service)) {
    const view = calledBy(service, around("", service))
    return isLike(service, view) ? view : service
  }
  if (!Predicate.isObjectOrArray(service)) return service
  const seen = new WeakMap<object, Map<PropertyKey, unknown>>(), target: object = service
  /** The same for the same, or `x.f === x.f` would be false. By name too: two members can be one function, or one effect. */
  const once = (name: PropertyKey, value: object, make: () => unknown) => {
    const ofValue = seen.get(value) ?? new Map<PropertyKey, unknown>()
    seen.set(value, ofValue)
    if (!ofValue.has(name)) ofValue.set(name, make())
    return ofValue.get(name)
  }
  const shown = (name: PropertyKey, value: unknown): unknown => {
    if (isWork(value)) return work && typeof name === "string" ? once(name, value, () => runningAs(value, work(value, name))) : value
    if (stream && typeof name === "string" && Stream.isStream(value)) return once(name, value, () => stream(value, name))
    if (group && typeof name === "string" && isGroup(value)) return once(name, value, () => group(value, name))
    if (!isCallable(value)) return value
    return once(name, value, () => calledBy(value, typeof name === "string" ? around(name, value) : (args) => Reflect.apply(value, target, args)))
  }
  const names = [...membersOf(service), ...chainOf(service).flatMap((x) => Object.getOwnPropertySymbols(x)).filter((name) => isMethod(read(service, name)))]
  const view: unknown = Object.create(target, Object.fromEntries(names.map((name) => [name, {
    enumerable: !Object.hasOwn(target, name) || Object.prototype.propertyIsEnumerable.call(target, name), configurable: true,
    get: () => shown(name, Reflect.get(target, name)), set: (value: unknown) => {
      if (!chainOf(target).some((x) => Reflect.getOwnPropertyDescriptor(x, name)?.set)) throw new Error(`${String(name)} of a service cannot be replaced, as all who use the service would get that: make a copy, { ...service, ${String(name)} }`)
      Reflect.set(target, name, value)
    }
  }])))
  if (!isLike(service, view)) return service
  views.set(Object.preventExtensions(view), target)
  return view
}
/** `service` for somebody who wraps it: a copy has everything, and the service itself cannot be changed. */
export const copyable = <S>(service: S): S =>
  !Predicate.isObjectOrArray(service) || !isService(service) || views.has(service) ? service
    : viewOf(service, { method: (_name, method) => (args) => Reflect.apply(method, service, args) })
