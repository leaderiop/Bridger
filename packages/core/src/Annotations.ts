// Typed labels that travel with a chain of calls (references/core behaviour 30).
import { Clock, Context, Duration, Effect, Exit, Option, Redacted, Schema } from "effect"
import { DuplicateAnnotationKey, MonotonicAnnotation } from "./Errors.js"
import { limitOf } from "./internal/duration.js"

/** Where the host may carry a label: to listeners of events, to the gate, to the capability policy, into the call log, into the audit trail, or, for a companion, to another host. */
export type Flow = "events" | "gate" | "policy" | "callLog" | "audit" | "wire"

/** A kind of label, declared once by whoever owns it. The host reads none but `Annotation.Deadline`. `Monotonic` is known wherever the key itself is. */
export interface AnnotationKey<A, Monotonic extends boolean = boolean> {
  /** "domain/name". Ids that begin with "bridger:" are the host's own. */
  readonly id: string
  /** Encodes the value for a record or a transport, as JSON. */
  readonly schema: Schema.Codec<A, unknown>
  /** What stays when a value meets one that is there: the first, the last, both. */
  combine(this: void, current: A, incoming: A): A // a method, so that keys of any value fit one list
  /** Once set, it can only be combined, through this API: neither replaced nor removed. */
  readonly monotonic: Monotonic
  /** A key with "audit" or "callLog" must never hold a configuration value or a secret: a trail is kept long and read widely. */
  readonly flows: ReadonlyArray<Flow>
}
/** One label as JSON. */
export const AnnotationEntry = Schema.Struct({ key: Schema.String, value: Schema.Json })
export type AnnotationEntry = typeof AnnotationEntry.Type

/**
 * Labels, at most one value for each key; made only by the functions here, and never changed.
 *
 * They are claims of the code that set them. The host carries them and refuses nothing for a taint or a provenance; code
 * that provides `CurrentAnnotations` itself, or starts work in a fresh fiber, can drop any of them.
 */
export interface Annotations {
  readonly get: <A>(key: AnnotationKey<A>) => Option.Option<A>
  /** The ids, in order. */
  readonly keys: ReadonlyArray<string>
}
interface Entry<A = unknown> { readonly key: AnnotationKey<A>; readonly value: A }
/** The very key that the value was set with: another of the same id may be of another type. */
const isOf = <A>(entry: Entry | undefined, key: AnnotationKey<A>): entry is Entry<A> => entry?.key === key
class Bag implements Annotations {
  readonly #entries: ReadonlyMap<string, Entry>
  readonly keys: ReadonlyArray<string>
  constructor(entries: ReadonlyMap<string, Entry>) {
    this.#entries = new Map([...entries].sort(([a], [b]) => a < b ? -1 : 1))
    this.keys = Object.freeze([...this.#entries.keys()])
    Object.freeze(this)
  }
  get<A>(key: AnnotationKey<A>): Option.Option<A> {
    const entry = this.#entries.get(key.id)
    return isOf(entry, key) ? Option.some(entry.value) : Option.none()
  }
  /** Undefined for anything but a bag made here. */
  static entriesOf(bag: unknown): ReadonlyMap<string, Entry> | undefined {
    return typeof bag === "object" && bag !== null && #entries in bag ? bag.#entries : undefined
  }
}
const entriesOf = (bag: Annotations) => Bag.entriesOf(bag) ?? new Map<string, Entry>()
const empty: Annotations = new Bag(new Map())

const key = <A, Monotonic extends boolean>(id: string, options: Omit<AnnotationKey<A, Monotonic>, "id">): AnnotationKey<A, Monotonic> => Object.freeze({ ...options, id, flows: Object.freeze([...options.flows]) })
/** Those of `a`, then what `b` adds, up to `limit`. */
const appended = <A>(same: (x: A, y: A) => boolean, limit: number) => (a: ReadonlyArray<A>, b: ReadonlyArray<A>): ReadonlyArray<A> =>
  b.reduce((all, x) => all.length >= limit || all.some((y) => same(x, y)) ? all : [...all, x], a)
const Deadline = key("bridger:deadline", { schema: Schema.Struct({ at: Schema.Finite }), combine: (a, b) => b.at < a.at ? b : a, monotonic: true, flows: ["events", "gate", "policy", "callLog"] })
const Taint = key("bridger:taint", { schema: Schema.ReadonlySet(Schema.String), combine: (a, b) => new Set([...a, ...b]), monotonic: true, flows: ["events", "gate", "policy", "callLog", "audit", "wire"] })
const Source = Schema.Struct({ source: Schema.String, ref: Schema.optionalKey(Schema.String) })
const Provenance = key("bridger:provenance", { schema: Schema.Array(Source), combine: appended((x, y) => x.source === y.source && x.ref === y.ref, 32), monotonic: true, flows: ["events", "gate", "policy", "callLog", "audit", "wire"] })
const Provider = Schema.Struct({ id: Schema.String, realm: Schema.String, version: Schema.optionalKey(Schema.String), digest: Schema.optionalKey(Schema.String) })
const Via = key("bridger:via", { schema: Schema.Array(Provider), combine: appended((x, y) => x.id === y.id && x.realm === y.realm, 8), monotonic: true, flows: ["gate", "policy", "callLog", "audit"] })
const OWN: ReadonlySet<unknown> = new Set([Deadline, Taint, Provenance, Via])

const set = <A>(bag: Annotations, key: AnnotationKey<A>, value: (current: Option.Option<A>) => Option.Option<A>): Annotations => {
  const entries = new Map(entriesOf(bag)), there = entries.get(key.id)
  // Another key of that name could have other rules, and so remove what this one protects.
  if ((there && !isOf(there, key)) || (key.id.startsWith("bridger:") && !OWN.has(key))) throw new DuplicateAnnotationKey({ id: key.id })
  Option.match(value(isOf(there, key) ? Option.some(there.value) : Option.none()), { onNone: () => entries.delete(key.id), onSome: (next) => entries.set(key.id, { key, value: next }) })
  return new Bag(entries)
}
const add = <A>(bag: Annotations, key: AnnotationKey<A>, value: NoInfer<A>): Annotations =>
  set(bag, key, Option.match({ onNone: () => Option.some(value), onSome: (current) => Option.some(key.combine(current, value)) }))
const replace = <A>(bag: Annotations, key: AnnotationKey<A>, value: Option.Option<A>): Annotations => {
  if (key.monotonic) throw new MonotonicAnnotation({ id: key.id })
  return set(bag, key, () => value)
}

const hasRedacted = (value: unknown, seen = new Set<unknown>()): boolean => {
  if (Redacted.isRedacted(value)) return true
  if (typeof value !== "object" || value === null || seen.has(value)) return false
  seen.add(value)
  const fields = Reflect.ownKeys(value).map((name): unknown => Reflect.get(value, name))
  const held: Iterable<unknown> = value instanceof Map ? [...value].flat() : value instanceof Set ? value : []
  return [...fields, ...held].some((x) => hasRedacted(x, seen))
}
/** Runs code of a key's owner on one value. */
const attempt = <A>(code: () => Exit.Exit<A, unknown>): Option.Option<A> => {
  try { return Exit.getSuccess(code()) } catch { return Option.none() }
}
const toJson = Schema.decodeUnknownExit(Schema.fromJsonString(Schema.Json))
const encoded = ({ key, value }: Entry): Option.Option<Schema.Json> => Option.flatMap(
  attempt(() => hasRedacted(value) ? Exit.fail("redacted") : Schema.encodeUnknownExit(Schema.toCodecJson(key.schema))(value)),
  // Through text: what is recorded is then JSON for certain, and nobody else holds it.
  (json) => attempt(() => toJson(JSON.stringify(json))))

export const Annotations = {
  empty,
  /** Combined with what is there. Throws `DuplicateAnnotationKey` for another key object of the same id. */
  add,
  /** Only the keys that declare `flow`. */
  filter: (bag: Annotations, flow: Flow): Annotations => {
    const kept = [...entriesOf(bag)].filter(([, { key }]) => key.flows.includes(flow))
    return kept.length === 0 ? empty : new Bag(new Map(kept))
  },
  /** By id. `omitted` names what has no JSON form or holds a `Redacted`. To send labels to another host, encode those that `filter(bag, "wire")` leaves. */
  encode: (bag: Annotations): { readonly entries: ReadonlyArray<AnnotationEntry>; readonly omitted: ReadonlyArray<string> } => {
    const entries: Array<AnnotationEntry> = [], omitted: Array<string> = []
    for (const [id, entry] of entriesOf(bag)) Option.match(encoded(entry), { onNone: () => omitted.push(id), onSome: (value) => entries.push({ key: id, value }) })
    return { entries, omitted }
  },
  /** What another host sent, for the `keys` that the receiver knows; `rejected` names the rest. Add it to what the fiber carries, as `CallerContext.serve` does. */
  decode: (entries: ReadonlyArray<AnnotationEntry>, keys: ReadonlyArray<AnnotationKey<unknown>>): { readonly bag: Annotations; readonly rejected: ReadonlyArray<string> } => {
    let bag = empty
    const rejected: Array<string> = []
    for (const { key: id, value } of entries) {
      const key = keys.find((key) => key.id === id)
      const next = key ? attempt(() => Exit.map(Schema.decodeUnknownExit(Schema.toCodecJson(key.schema))(value), (value) => add(bag, key, value))) : Option.none()
      if (Option.isSome(next)) bag = next.value
      else rejected.push(id)
    }
    return { bag, rejected }
  }
}

/** The labels of whatever the fiber does. Set them with `Annotation.add`. Code of a plugin that the host starts never sees those of the call which caused it. */
export const CurrentAnnotations = Context.Reference<Annotations>("@bridger/core/CurrentAnnotations", { defaultValue: () => empty })
/** What is no bag made here could carry a label nobody declared. */
const checked = (bag: Annotations, where: string): Effect.Effect<Annotations> => Bag.entriesOf(bag) ? Effect.succeed(bag)
  : Effect.as(Effect.logError(`Bridger: ${where} holds something that Annotations did not make; it counts as empty`), empty)
const current: Effect.Effect<Annotations> = Effect.flatMap(CurrentAnnotations, (bag) => checked(bag, "CurrentAnnotations"))
const during = (change: (bag: Annotations) => Annotations) => <X, E, R>(effect: Effect.Effect<X, E, R>): Effect.Effect<X, E, R> =>
  Effect.flatMap(current, (bag) => Effect.provideService(effect, CurrentAnnotations, change(bag)))
/** Runs `effect` with all of `bag` combined into what the fiber carries. */
export const combining = (bag: Annotations) => <X, E, R>(effect: Effect.Effect<X, E, R>): Effect.Effect<X, E, R> =>
  Effect.flatMap(checked(bag, "a CallerContext"), (given) => during((mine) => [...entriesOf(given).values()].reduce((all, { key, value }) => add(all, key, value), mine))(effect))

export const Annotation = {
  /** Declares a kind of label. Keep the object: the id alone does not find a value. */
  key,
  /** Runs an effect with `value` combined into the labels it carries. */
  add: <A>(key: AnnotationKey<A>, value: NoInfer<A>) => during((bag) => add(bag, key, value)),
  /** Runs an effect with this value alone, or without one. It compiles only for a key that is known not to be monotonic; should another get here all the same, it dies with `MonotonicAnnotation`. */
  replace: <A>(key: AnnotationKey<A, false>, value: Option.Option<NoInfer<A>>) => during((bag) => replace(bag, key, value)),
  current,
  get: <A>(key: AnnotationKey<A>): Effect.Effect<Option.Option<A>> => Effect.map(current, (bag) => bag.get(key)),
  /** When the caller stops waiting, in milliseconds of `Clock`. It shortens a timeout that a wait already has, and nothing else. The earlier one counts. */
  Deadline,
  /** Names for what is not to be trusted. They add up. */
  Taint,
  /** Where data came from, as whoever added it claims. The first 32 stay. */
  Provenance,
  /** The plugins whose services the call went through. Only the host sets it. */
  Via
}

/** Those of one change: the fiber's, and what its `context` gives. No context takes away a label that is only ever combined. */
export const annotationsOf = (given: Annotations | undefined): Effect.Effect<Annotations> => Effect.flatMap(current, (mine) => given === undefined ? Effect.succeed(mine)
  : Effect.map(checked(given, "a context"), (given) => [...entriesOf(given).values()].reduce((all, { key, value }) => key.monotonic ? add(all, key, value) : replace(all, key, Option.some(value)), mine)))

const MAX_ENTRIES = 16, MAX_BYTES = 4096
/** As UTF-8. Text from `JSON.stringify` holds no half surrogate pair, at which `encodeURIComponent` would throw. */
const bytesOf = (json: string) => encodeURIComponent(json).replace(/%../g, "%").length
/** What an audit record says of them. */
export const recorded = (bag: Annotations) => {
  const { entries, omitted } = Annotations.encode(Annotations.filter(bag, "audit")), kept: Array<AnnotationEntry> = [], left = [...omitted]
  for (const entry of entries)
    if (kept.length < MAX_ENTRIES && bytesOf(JSON.stringify([...kept, entry])) <= MAX_BYTES) kept.push(entry)
    else left.push(entry.key)
  return { ...(kept.length > 0 && { annotations: kept }), ...(left.length > 0 && { annotationsOmitted: left.sort() }) }
}

/** What is left of `timeout` before the deadline of `bag`, in milliseconds, where less than nothing is nothing; "past" when that has gone by. */
export const withinDeadline = (bag: Annotations, timeout: Duration.Input | "forever"): Effect.Effect<number | "past"> => Effect.map(Clock.currentTimeMillis, (now) => {
  const own = Math.max(0, Duration.toMillis(limitOf(timeout))), left = Option.match(bag.get(Deadline), { onNone: () => Infinity, onSome: ({ at }) => at - now })
  return left <= 0 ? "past" : left < own ? left : own
})
