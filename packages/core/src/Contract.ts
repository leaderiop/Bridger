// A service with a version and a description of its methods, so that two copies of it can be compared (references/core behaviour 26). Pure: it registers nothing and runs nothing.
import { Context, Duration, Option, Predicate, Schema, type Effect, type Stream } from "effect"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { isPositiveFinite } from "./internal/duration.js"
import { onlyAdds, type Shape } from "./internal/onlyAdds.js"
import type { EventMode } from "./internal/eventMode.js"
import type { ContractDescriptor } from "./Snapshot.js"

/** "MAJOR.MINOR.PATCH", without a suffix. */
export type ContractVersion = string
/** "^2", "^2.3", "^2.3.1", "~2.3", "~2.3.1" or "2.3.1": one interval within one major. "^0.3" goes up to 0.4. */
export type ContractRange = string

/** What goes in and comes out of one method, by its schemas. */
export interface MethodSpec {
  readonly payload: Schema.Codec<unknown, unknown>
  readonly success: Schema.Codec<unknown, unknown>
  /** Absent: it never fails. */
  readonly error?: Schema.Codec<unknown, unknown>
  /** The method returns a `Stream` of `success`. */
  readonly stream?: boolean
  /** How long one call may take where it crosses to another host. The host itself never enforces it. */
  readonly timeout?: Duration.Input
  /** In place of the digest that is computed from the schemas, for those that have no JSON Schema. Two that differ never fit, whatever the versions. */
  readonly digest?: string
}
/** A member that runs only in the process of its caller. */
export interface LocalMember { readonly local: true; readonly stream?: true }
export type Methods = Readonly<Record<string, MethodSpec>>
export type Members = Readonly<Record<string, MethodSpec | LocalMember>>

const REFERENCE = "~@bridger/core/Contract"
/**
 * Says at which version, and with which methods, something is there: a contract itself, at its own version and with all it has, or
 * what `Contract.at` gives for less. For `provides` and `implements`. A range says no such thing.
 */
export interface ContractClaim<out Self, out Shape> extends Context.Key<Self, Shape> {
  /** With the schemas of the claimant's own copy of the contract. */
  readonly descriptor: ContractDescriptor
}
/** The service key itself, with a version. It stands wherever the key does: in a definition, in `yield*` and in `Context`. */
export interface Contract<out Self, out Shape, out M extends Members = Members> extends ContractClaim<Self, Shape> {
  readonly [REFERENCE]: "contract"
  readonly serviceKey: Context.Key<Self, Shape>
  /** The part of `key` before "@". */
  readonly name: string
  readonly version: ContractVersion
  readonly methods: M
  /** Made with `Contract.local`: it must not be served to another host, nor provided from one. */
  readonly local: boolean
  /** The rule that it breaks: no plugin that names it can be installed. */
  readonly invalid?: string
  /**
   * For `requires` and `optional`: any version of that range will do. List in `sometimes` what its lowest version does not have, or a provider without that is refused: those
   * members are then optional, so that the compiler has you look whether they are there. Ask for the service with what this gives.
   */
  readonly range: {
    // Not generic: beside a generic call in `requires`, the parameters of a method that `Effect.fn` makes in `make` would be `any`. See `Unprompted` in Plugin.ts.
    (range: ContractRange): ContractRequirement<Self, Shape>
    <const Sometimes extends ReadonlyArray<keyof Shape & string>>(range: ContractRange, options: { readonly sometimes: Sometimes }): ContractRequirement<[Sometimes[number]] extends [never] ? Self : Partly<Self, Sometimes[number]>, WithSome<Shape, Sometimes[number]>>
  }
}
declare const PartlyTypeId: unique symbol
/** The identifier of a service `I` that may lack these members: another one than `I`, so that nobody gets it by the plain key, whose type has them all. */
export interface Partly<out I, out Names extends string> { readonly [PartlyTypeId]: readonly [I, Names] }
/** `Shape`, of which these members may be missing. */
export type WithSome<Shape, Names extends PropertyKey> = [Names] extends [never] ? Shape : Omit<Shape, Names> & { readonly [K in keyof Shape & Names]?: Shape[K] }
/** A contract at any version of a range. */
export interface ContractRequirement<out Self, out Shape> extends Context.Key<Self, Shape> {
  readonly [REFERENCE]: "requirement"
  readonly contract: Contract<unknown, unknown>
  readonly range: ContractRange
  readonly sometimes: ReadonlyArray<string>
}
/** A contract at an earlier version than that of the copy at hand, or with fewer methods. */
export interface ContractProvision<out Self, out Shape> extends ContractClaim<Self, Shape> {
  readonly [REFERENCE]: "provision"
  readonly contract: Contract<Self, Shape>
}
type Reference = Contract<unknown, unknown> | ContractRequirement<unknown, unknown> | ContractProvision<unknown, unknown>
/** By a name and not by a class: a plugin may bring a copy of this package. */
const isReference = (key: Context.Key<unknown, unknown>): key is Reference => Predicate.hasProperty(key, REFERENCE)
const contractOf = (reference: Reference): Contract<unknown, unknown> => reference[REFERENCE] === "contract" ? reference : reference.contract

// ---- versions
type Parts = readonly [major: number, minor: number, patch: number]
const PART = "(0|[1-9]\\d*)"
const VERSION = new RegExp(`^${PART}\\.${PART}\\.${PART}$`), RANGE = new RegExp(`^([~^]?)${PART}(?:\\.${PART})?(?:\\.${PART})?$`)
const partsOf = (version: string): Parts | undefined => {
  const [, major, minor, patch] = VERSION.exec(version) ?? []
  return major === undefined ? undefined : [Number(major), Number(minor), Number(patch)]
}
const compare = (a: Parts, b: Parts) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
export const isEarlier = (version: string, than: string) => {
  const [a, b] = [partsOf(version), partsOf(than)]
  return a !== undefined && b !== undefined && compare(a, b) < 0
}
/** From `from` up to, but not including, `to`. Every form of the grammar lies within one major. */
const intervalOf = (range: string): { readonly from: Parts; readonly to: Parts } | undefined => {
  const [, sign, first, second, third] = RANGE.exec(range) ?? []
  if (first === undefined) return undefined
  const from: Parts = [Number(first), Number(second ?? 0), Number(third ?? 0)], [major, minor, patch] = from
  const minorAfter: Parts = [major, minor + 1, 0]
  // "^0", "~2" and "2.3" are no ranges.
  if (sign === "^") return major > 0 ? { from, to: [major + 1, 0, 0] } : second === undefined ? undefined : { from, to: minorAfter }
  if (sign === "~") return second === undefined ? undefined : { from, to: minorAfter }
  return third === undefined ? undefined : { from, to: [major, minor, patch + 1] }
}
export const isRange = (range: string): boolean => intervalOf(range) !== undefined
/** False too for what is no version or no range. */
export const satisfies = (version: ContractVersion, range: ContractRange): boolean => {
  const at = partsOf(version), interval = intervalOf(range)
  return at !== undefined && interval !== undefined && compare(at, interval.from) >= 0 && compare(at, interval.to) < 0
}
/** The highest of `versions` within the range. */
export const maxSatisfying = (versions: ReadonlyArray<ContractVersion>, range: ContractRange): Option.Option<ContractVersion> => Option.map(
  versions.reduce<Option.Option<{ readonly version: string; readonly parts: Parts }>>((best, version) => {
    const parts = partsOf(version)
    return parts && satisfies(version, range) && !Option.exists(best, (x) => compare(x.parts, parts) >= 0) ? Option.some({ version, parts }) : best
  }, Option.none()), ({ version }) => version)
/** What is wrong with `range` as one of this contract, whose own version is sound. */
export const rangeProblem = ({ key, version }: { readonly key: string; readonly version: ContractVersion }, range: ContractRange): string | undefined => {
  const interval = intervalOf(range)
  if (!interval) return `${JSON.stringify(range)} is not a range`
  return interval.from[0] === partsOf(version)?.[0] ? undefined : `${range} is not of the major of ${key}`
}

// ---- digests
/** Under these, the names are those of fields or definitions, and not words of JSON Schema: a field may be called "title". */
const NAMED = new Set(["properties", "patternProperties", "definitions", "$defs"])
/** The same for schemas that mean the same on the wire, in whatever order they were written, and whatever is said about them. */
const canonical = (value: unknown, holds: "schema" | "names"): Schema.Json => {
  if (Array.isArray(value)) return value.map((x) => canonical(x, holds))
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value
  if (typeof value !== "object" || value === null) return null
  const fields = Object.entries(value).filter(([name, x]) => x !== undefined && (holds !== "schema" || (name !== "title" && name !== "description" && name !== "examples")))
  return Object.fromEntries(fields.sort(([a], [b]) => byCodeUnit(a, b)).map(([name, x]) => {
    const inside = holds === "schema" && NAMED.has(name) ? "names" : "schema"
    // The order of `required` is that of the fields.
    return [name, canonical(holds === "schema" && name === "required" && Array.isArray(x) ? x.map(String).sort(byCodeUnit) : x, inside)]
  }))
}
const shapeOf = (schema: Schema.Codec<unknown, unknown>): Shape => {
  const document = Schema.toJsonSchemaDocument(schema)
  return { schema: canonical(document.schema, "schema"), definitions: Object.fromEntries(Object.entries(document.definitions).map(([name, x]) => [name, canonical(x, "schema")])) }
}
/** FNV-1a, 64 bits, by code unit. It tells two versions of a schema apart; it protects against nobody. */
const hashOf = (text: string): string => {
  let hash = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++) hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n)
  return hash.toString(16).padStart(16, "0")
}
type MethodSchemas = ContractDescriptor["schemas"][number]
const schemasOf = (method: string, { digest, error, payload, stream = false, success }: MethodSpec): MethodSchemas | undefined => {
  if (digest !== undefined) return { method, digest }
  try {
    const shapes = { payload: shapeOf(payload), success: shapeOf(success), ...(error && { error: shapeOf(error) }), stream }
    return { method, digest: hashOf(JSON.stringify([shapes.payload, shapes.success, shapes.error ?? null, stream])), shapes }
  } catch {
    // It has no JSON Schema, so there is nothing to compare.
    return undefined
  }
}

// ---- making one
/** Another key of the same service, which carries `own`. */
const keyed = <Self, Shape, X extends object>({ key }: Context.Key<Self, Shape>, own: X): Context.Key<Self, Shape> & X => {
  const made = Context.Service<Self, Shape>(key)
  // A key is a function, and the name of one cannot be assigned.
  Reflect.deleteProperty(made, "name")
  return Object.assign(made, own)
}

/** The keys of local contracts: a plugin may name one by its bare key, and must not get around `Contract.proposal` by that. */
const localKeys = new WeakSet<Context.Key<unknown, unknown>>()
/** Whether the service that `key` means, with or without a version, has a local contract. */
export const isLocal = (key: Context.Key<unknown, unknown>): boolean => isReference(key) ? contractOf(key).local : localKeys.has(key)

/** The types tell apart who lists `sometimes`; the key is the same. */
function rangeOf<Self, Shape>(make: (range: ContractRange, options?: { readonly sometimes: ReadonlyArray<string> }) => ContractRequirement<Self, Shape>): Contract<Self, Shape>["range"]
function rangeOf(make: unknown) { return make }

/** See `ProposalOptions`. */
export type Participants = "closed" | "open"
type Kind = "remote" | "local" | "proposal" | "point" | "extension"
const isMethod = (spec: MethodSpec | LocalMember): spec is MethodSpec => !Predicate.hasProperty(spec, "local")
const problemOf = (serviceId: string, version: string, methods: Members, kind: Kind): string | undefined => {
  const major = /^.+@(0|[1-9]\d*)$/s.exec(serviceId)?.[1], parts = partsOf(version)
  if (major === undefined) return `the service id does not end with "@" and a major version`
  if (!parts) return `${JSON.stringify(version)} is not a version`
  if (Number(major) !== parts[0]) return `version ${version} is not of the major in the service id`
  if (Object.keys(methods).length === 0) return "it has no methods"
  for (const [name, spec] of Object.entries(methods)) {
    if (!isMethod(spec)) continue
    if (spec.timeout !== undefined && !isPositiveFinite(spec.timeout)) return `the timeout of ${name} is not a positive finite duration`
    if (kind !== "proposal") continue
    if (spec.stream) return `${name} returns a stream, which a proposal cannot`
    if (!Schema.isSchema(spec.payload) || !Schema.isSchema(spec.success)) return `${name} has no schema for its payload or its success, which a proposal needs`
  }
  return undefined
}
const build = <Self, Shape, const M extends Members>(serviceKey: Context.Key<Self, Shape>, version: string, methods: M, kind: Kind, { accepts, listed = [], participants, schemas: given }: { readonly schemas?: { readonly version: ContractVersion; readonly methods: ReadonlyArray<MethodSchemas> }; readonly listed?: ReadonlyArray<string>; readonly accepts?: ContractRange; readonly participants?: Participants } = {}): Contract<Self, Shape, M> => {
  const serviceId = serviceKey.key, name = serviceId.replace(/@[^@]*$/, "")
  const specs = Object.entries(methods).sort(([a], [b]) => byCodeUnit(a, b)), remote = specs.flatMap(([method, spec]) => isMethod(spec) ? [{ method, spec }] : [])
  const twice = listed.find((member, i) => listed.indexOf(member) < i)
  const invalid = problemOf(serviceId, version, methods, kind) ?? (twice === undefined ? undefined : `it lists ${twice} twice`) ?? (accepts === undefined ? undefined : rangeProblem({ key: serviceId, version }, accepts))
  const descriptor: ContractDescriptor = {
    serviceId, name, version, schemaVersion: given?.version ?? version, methods: specs.map(([method]) => method), local: kind === "local" || kind === "point" || kind === "extension", ...(kind === "extension" && { exact: true as const }), ...(participants && { proposal: participants }), ...(accepts !== undefined && { accepts }),
    timeouts: remote.flatMap(({ method, spec: { timeout } }) => timeout !== undefined && isPositiveFinite(timeout) ? [{ method, millis: Duration.toMillis(Duration.fromInputUnsafe(timeout)) }] : []),
    schemas: given?.methods ?? remote.flatMap(({ method, spec }) => {
      const schemas = schemasOf(method, spec)
      return schemas ? [schemas] : []
    })
  }
  const contract: Contract<Self, Shape, M> = keyed(serviceKey, {
    [REFERENCE]: "contract" as const, serviceKey, name, version, methods, local: descriptor.local, descriptor, ...(invalid !== undefined && { invalid }),
    range: rangeOf<Self, Shape>((range, { sometimes = [] } = { sometimes: [] }) => keyed(serviceKey, { [REFERENCE]: "requirement" as const, contract, range, sometimes }))
  })
  if (kind === "local") localKeys.add(serviceKey)
  return contract
}

type Fails<M> = M extends { readonly error: { readonly Type: infer E } } ? E : never
/** The method that a spec describes. */
type MethodOf<M extends MethodSpec> = (payload: M["payload"]["Type"]) => M extends { readonly stream: true } ? Stream.Stream<M["success"]["Type"], Fails<M>> : Effect.Effect<M["success"]["Type"], Fails<M>>
type IsSame<X, Y> = [X] extends [Y] ? ([Y] extends [X] ? true : false) : false
/** `M`, unless the service is not what it describes: then the error stands at the method that differs. */
export type Describes<Shape, M extends Methods> =
  & { readonly [K in keyof M]: K extends keyof Shape ? IsSame<Shape[K], MethodOf<M[K]>> extends true ? M[K] : { readonly "the service has another method of this name": Shape[K] } : { readonly "the service has no such method": K } }
  & { readonly [K in Exclude<keyof Shape, keyof M>]: MethodSpec }
type Exhaustive<Shape, N extends ReadonlyArray<string>> = [Exclude<keyof Shape & string, N[number]>] extends [never] ? unknown : { readonly missingMembers: Exclude<keyof Shape & string, N[number]> }

type StreamsOf<Shape> = { [N in keyof Shape & string]-?: NonNullable<Shape[N]> extends (...args: never) => Stream.Stream<unknown, unknown, unknown> ? N : never }[keyof Shape & string]
/** Which methods return a `Stream`: a `Broker` has to know that before it calls one. Only for a service that has such methods, and then all of them. */
type Streaming<Shape> = [StreamsOf<Shape>] extends [never] ? { readonly streams?: never } : { readonly streams: ReadonlyArray<StreamsOf<Shape>> }
/** Keeps the types of its schemas. */
export const method = <const M extends MethodSpec>(spec: M): M => spec
/**
 * The contract of a service whose key ends with "@" and its major version. Within that major a later version may add methods,
 * optional fields to a payload and fields to a success, and change nothing else. When a plugin is installed, the schemas of both
 * sides are compared by that rule; what a value means, nobody can check. It never throws; what is wrong with it is told then too.
 */
export const make = <Self, Shape, const M extends Methods>(key: Context.Key<Self, Shape>, { methods, version }: { readonly version: ContractVersion; readonly methods: M & Describes<Shape, NoInfer<M>> }): Contract<Self, Shape, M> =>
  build<Self, Shape, M>(key, version, methods, "remote")
/** As `make`, but nobody checks that the service has these methods: for tools that make a contract from data. */
export const makeUnchecked = <Self, Shape, const M extends Methods>(key: Context.Key<Self, Shape>, { methods, version }: { readonly version: ContractVersion; readonly methods: M }): Contract<Self, Shape, M> => build(key, version, methods, "remote")
/**
 * The contract of a service that cannot leave the process: its members take the transaction of their caller, or an effect, or are
 * objects. All of them are listed, by name. Nobody may serve it to another host, provide it from one or generate a client for it.
 */
export const local = <Self, Shape, const N extends ReadonlyArray<keyof Shape & string>>(key: Context.Key<Self, Shape>, { members, streams = [], version }: { readonly version: ContractVersion; readonly members: N & Exhaustive<Shape, NoInfer<N>> } & Streaming<Shape>): Contract<Self, Shape, Readonly<Record<string, LocalMember>>> => {
  const listed: ReadonlyArray<string> = members, streaming: ReadonlyArray<string> = streams
  return build(key, version, Object.fromEntries(listed.map((member) => [member, { local: true, ...(streaming.includes(member) && { stream: true as const }) } as const])), "local", { listed })
}
export interface ProposalOptions<Shape, M extends Methods> {
  readonly version: ContractVersion
  readonly methods: M & Describes<Shape, NoInfer<M>>
  /**
   * Whether a plugin that implements it may itself use a service with a local contract, such as a database. "closed", the default: no, so that it can only propose and never
   * write. "open": yes, as for a rule that reads what it judges by; that it does not write is then its own word. `withheld` of the registry holds for both.
   */
  readonly participants?: Participants
}
/** A contract whose methods take data and answer with data, for `Proposals.collect` and `decide`: whoever implements it is given no way to write. */
export const proposal = <Self, Shape, const M extends Methods>(key: Context.Key<Self, Shape>, { methods, participants = "closed", version }: ProposalOptions<Shape, M>): Contract<Self, Shape, M> =>
  build<Self, Shape, M>(key, version, methods, "proposal", { participants })
/** `contract` as it is at `version`, with these methods alone. */
const descriptorAt = (contract: ContractDescriptor, version: ContractVersion, methods: ReadonlyArray<string>): ContractDescriptor => ({
  ...contract, version, methods: [...methods].sort(byCodeUnit), timeouts: contract.timeouts.filter(({ method }) => methods.includes(method)), schemas: contract.schemas.filter(({ method }) => methods.includes(method))
})
/** For `provides` and `implements`: what one has who speaks an earlier version than its copy of the contract. It may claim less, never more, and its service has to have what it claims. */
export const at = <Self, Shape, const N extends keyof Shape & string>(contract: Contract<Self, Shape>, version: ContractVersion, { methods }: { readonly methods: ReadonlyArray<N> }): ContractProvision<Self, Pick<Shape, N>> =>
  keyed(contract.serviceKey, { [REFERENCE]: "provision" as const, contract, descriptor: descriptorAt(contract.descriptor, version, methods) })
/** What is known of a contract by what a manifest says of it. Without `schemas` its version and methods alone are compared. */
export const described = (serviceId: string, version: ContractVersion, methods: ReadonlyArray<string>, schemas?: { readonly version: ContractVersion; readonly methods: ReadonlyArray<MethodSchemas> }): Contract<unknown, Readonly<Record<string, unknown>>> =>
  build(Context.Service<unknown, Readonly<Record<string, unknown>>>(serviceId), version, Object.fromEntries(methods.map((name) => [name, { local: true } as const])), "remote", { listed: methods, ...(schemas && { schemas }) })
/** All versions that may only have added to each other: those of the major, or for "0.3.1" of the minor. */
export const compatibleWith = (version: ContractVersion): ContractRange => {
  const [major, minor] = version.split(".")
  return major === "0" ? `^0.${minor}` : `^${major}`
}
/**
 * The key of an extension point: what is behind it is not called by whoever requires it, but takes what they add. So `methods` say what goes in, and an owner
 * of any compatible version will do, unless it `accepts` fewer. Never leaves the process.
 */
export const pointed = <Self, Shape, const M extends Members>(id: string, version: ContractVersion, methods: M, accepts: ContractRange = compatibleWith(version)): Contract<Self, Shape, M> =>
  build(Context.Service<Self, Shape>(id), version, methods, "point", { accepts })
/** The same for who extends the methods of a service, each of which has to be the same for both. */
export const extended = <Self, Shape>(id: string, contract: Contract<unknown, unknown>, members: ReadonlyArray<string>): Contract<Self, Shape> => {
  const methods: Members = contract.methods
  return build<Self, Shape, Members>(Context.Service<Self, Shape>(id), contract.version, Object.fromEntries(Object.entries(methods).filter(([name]) => members.includes(name))), "extension", { accepts: compatibleWith(contract.version) })
}
/** Whether a key is that of an extension point. */
export const isPoint = (key: Context.Key<unknown, unknown>): boolean => isReference(key) && contractOf(key).descriptor.accepts !== undefined
/** Whether it is one whose own `make` gives the registry: the point for those who extend a service is served by `Extensible`. */
export const isMadeByPoint = (key: Context.Key<unknown, unknown>): boolean => isPoint(key) && isReference(key) && contractOf(key).descriptor.exact !== true
/** How everybody who decodes what a contract describes must do it: what they do not know is dropped, and never an error. The host itself decodes nothing. */
export const parseOptions: { readonly onExcessProperty: "ignore" } = Object.freeze({ onExcessProperty: "ignore" })

// ---- what a definition says with one
export type Position = "requires" | "optional" | "provides"
/** The rule that a key of a definition breaks where it stands, if it has a version. */
export const referenceProblem = (key: Context.Key<unknown, unknown>, position: Position): string | undefined => {
  if (!isReference(key)) return undefined
  const contract = contractOf(key), { descriptor, invalid } = contract, about = `contract ${contract.key}: `
  if (invalid !== undefined) return about + invalid
  switch (key[REFERENCE]) {
    case "contract": return undefined
    case "requirement": {
      const problem = position === "provides" ? "a range stands in provides" : rangeProblem(contract, key.range)
      return problem && about + problem
    }
    case "provision": {
      if (position !== "provides") return `${about}what Contract.at gives stands in ${position}`
      const { methods, version } = key.descriptor
      if (partsOf(version)?.[0] !== partsOf(descriptor.version)?.[0]) return `${about}${JSON.stringify(version)} is not a version of its major`
      if (isEarlier(descriptor.version, version)) return `${about}version ${version} is above ${descriptor.version}`
      return methods.length > 0 && methods.every((name) => descriptor.methods.includes(name)) ? undefined : `${about}the methods at ${version} are none, or not all of the contract`
    }
  }
}
/** What a consumer accepts, and the copy of the contract that it was built with. */
export interface Required {
  readonly range: ContractRange
  readonly contract: ContractDescriptor
  /** The methods of that copy that may be missing. */
  readonly sometimes: ReadonlyArray<string>
}
/** What a key in `requires` or `optional` asks for; nothing if it has no version. */
export const requiredBy = (key: Context.Key<unknown, unknown>): Required | undefined => {
  if (!isReference(key)) return undefined
  switch (key[REFERENCE]) {
    case "contract": return isPoint(key)
      // It says what goes in, and an owner of an earlier version takes what it knows.
      ? { range: compatibleWith(key.version), contract: key.descriptor, sometimes: key.descriptor.methods } : { range: `^${key.version}`, contract: key.descriptor, sometimes: [] }
    case "requirement": return { range: key.range, contract: key.contract.descriptor, sometimes: key.sometimes }
    // It says what there is, and asks for nothing.
    case "provision": return undefined
  }
}
/** What a key in `provides` claims; nothing if it has no version. */
export const providedBy = (key: Context.Key<unknown, unknown>): ContractDescriptor | undefined => {
  if (!isReference(key)) return undefined
  switch (key[REFERENCE]) {
    case "contract": case "provision": return key.descriptor
    case "requirement": return undefined
  }
}
/** What a method gives, as far as a contract says: a member of a local contract, or a service without one, may be anything. */
export const returnedBy = (key: Context.Key<unknown, unknown>, method: string): "effect" | "stream" | "unknown" => {
  const methods: Members = isReference(key) ? contractOf(key).methods : {}, spec = Object.hasOwn(methods, method) ? methods[method] : undefined
  return spec && isMethod(spec) ? spec.stream === true ? "stream" : "effect" : "unknown"
}
/** Whether both mean the same service, though they may be different objects: two contracts are compared by version instead. */
export const isSameKey = (required: Context.Key<unknown, unknown>, provided: Context.Key<unknown, unknown>): boolean => {
  if (isReference(required) && isReference(provided)) return true
  const [a, b] = [required, provided].map((key) => isReference(key) ? contractOf(key).serviceKey : key)
  return a === b
}

/** Whether both can speak of one method: their schemas are the same, or the later version only added to them what a minor version may. */
const speakTheSame = (mine: MethodSchemas, theirs: MethodSchemas, versions: { readonly mine: string; readonly theirs: string }): boolean => {
  if (mine.digest === theirs.digest) return true
  if (!mine.shapes || !theirs.shapes || versions.mine === versions.theirs) return false
  const [older, newer] = isEarlier(versions.mine, versions.theirs) ? [mine.shapes, theirs.shapes] : [theirs.shapes, mine.shapes]
  return older.stream === newer.stream && onlyAdds(older.payload, newer.payload, "payload") && onlyAdds(older.success, newer.success, "success")
    && (older.error && newer.error ? onlyAdds(older.error, newer.error, "elsewhere") : older.error === newer.error)
}

export interface Mismatch { readonly provided?: ContractVersion; readonly accepts?: ContractRange; readonly missingMethods: ReadonlyArray<string>; readonly mismatchedMethods: ReadonlyArray<string> }
/** Whoever provides it says nothing of the contract. */
export const undeclared: Mismatch = { missingMethods: [], mismatchedMethods: [] }
/** Why what is provided will not do, if it will not. */
export const mismatchOf = ({ contract, range, sometimes }: Required, provided: ContractDescriptor | undefined): Mismatch | undefined => {
  if (!provided) return undeclared
  const { version } = provided
  if (!satisfies(version, range)) return { ...undeclared, provided: version }
  if (provided.accepts !== undefined && !satisfies(contract.version, provided.accepts)) return { ...undeclared, provided: version, accepts: provided.accepts }
  if (contract.exact) return extensionMismatch(contract, provided, contract.methods)
  const missingMethods = contract.methods.filter((name) => !provided.methods.includes(name) && !sometimes.includes(name))
  if (missingMethods.length > 0) return { ...undeclared, provided: version, missingMethods }
  const versions = { mine: contract.schemaVersion, theirs: provided.schemaVersion }
  const mismatchedMethods = contract.schemas.flatMap((mine) => {
    const theirs = provided.schemas.find(({ method }) => method === mine.method)
    return theirs && !speakTheSame(mine, theirs, versions) ? [mine.method] : []
  })
  return mismatchedMethods.length > 0 ? { ...undeclared, provided: version, mismatchedMethods } : undefined
}

const minorOf = (version: ContractVersion) => version.slice(0, version.lastIndexOf("."))
/**
 * Why who was built with the contract `mine` cannot extend `members` of a service of `theirs`. An extension both calls a method and answers for it, so
 * even what a minor version may add does not fit: the schemas have to be the same. Of a member without any, only the version tells.
 */
export const extensionMismatch = (mine: ContractDescriptor | undefined, theirs: ContractDescriptor, members: ReadonlyArray<string>): Mismatch | undefined => {
  // One of another service says nothing of this one.
  if (mine?.serviceId !== theirs.serviceId) return undeclared
  const isSameMinor = minorOf(mine.version) === minorOf(theirs.version)
  const fits = (member: string) => {
    const [own, other] = [mine, theirs].map(({ schemas }) => schemas.find(({ method }) => method === member)?.digest)
    return mine.methods.includes(member) && own === other && (own !== undefined || isSameMinor)
  }
  const mismatchedMethods = members.filter((member) => !fits(member))
  return mismatchedMethods.length > 0 ? { ...undeclared, provided: mine.version, mismatchedMethods } : undefined
}

// ---- what an event says with schemas
/** What an event carries, so that two packages which each declare it can be compared. */
export interface EventDescriptor { readonly version: ContractVersion; readonly schemas: MethodSchemas }
/** What tells an event: its id, and what it carries if it says so. */
export interface EventIdentity { readonly id: string; readonly described?: EventDescriptor }
/** An event as a definition lists it: the key itself will do. */
export interface EventRef extends EventIdentity { readonly mode: EventMode }
/** What is wrong with it, in place of a descriptor. */
export const eventDescriptor = (version: ContractVersion, spec: Omit<MethodSpec, "stream" | "timeout">): EventDescriptor | string => {
  if (!partsOf(version)) return `${JSON.stringify(version)} is not a version`
  const schemas = schemasOf("event", spec)
  return schemas ? { version, schemas } : "its schemas have no JSON Schema, so nothing can be compared: give a digest"
}
/**
 * Whether whoever dispatches with one and listens with the other mean the same, whichever of them is the later: of one major, a later version may add
 * optional fields to the payload. What a listener answers has to be the same, as either side may be the one that reads it.
 */
export const isSameEvent = (a: EventDescriptor, b: EventDescriptor): boolean => {
  if (partsOf(a.version)?.[0] !== partsOf(b.version)?.[0]) return false
  if (a.schemas.digest === b.schemas.digest) return true
  const [x, y] = [a.schemas.shapes, b.schemas.shapes], answersOf = (shapes: typeof x) => JSON.stringify([shapes?.success, shapes?.error ?? null])
  return x !== undefined && y !== undefined && answersOf(x) === answersOf(y) && speakTheSame({ ...a.schemas, shapes: { ...x, success: y.success } }, b.schemas, { mine: a.version, theirs: b.version })
}
