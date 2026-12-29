// The port that stands a string for a configuration value (references/core behaviour 22, step 4a of BEH-BR-188).
import { Context, Effect, Equal, Exit, Option, Schema, type Duration } from "effect"
import { Annotations, CurrentAnnotations } from "./Annotations.js"
import { Actor, CurrentActor, CurrentCorrelation } from "./Attribution.js"
import type { ConfigChange } from "./Audit.js"
import { ConfigFingerprintUnavailable } from "./Errors.js"
import { copied } from "./internal/copied.js"
import { detached } from "./internal/detached.js"
import { only } from "./internal/only.js"
import type { PluginId } from "./Snapshot.js"

/** The change that fingerprints are wanted for. */
export interface FingerprintQuery {
  readonly operation: "install" | "replace" | "reconfigure"
  readonly target: PluginId
  /** `install` does not decode: "raw" values are as the caller gave them, "decoded" ones as the plugin will see them. */
  readonly form: "raw" | "decoded"
}
/** The fingerprinter cannot answer. Its message stays with the host, as it may quote a value: the caller learns only that it failed. */
export class ConfigFingerprintFailed extends Schema.TaggedError<ConfigFingerprintFailed>()("ConfigFingerprintFailed", { message: Schema.String }) {}

/**
 * Lets an approval and a record tell which value they are about without holding it, as a keyed hash does. Optional, and
 * there is no default: which fields may leave the host, the key, and whether a value can be guessed from its fingerprint are
 * the application's to decide. Asked for each new value that `install`, `replace` or `reconfigure` brings, before the gate; while it
 * fails or needs longer than `fingerprintTimeout`, those calls fail with `ConfigFingerprintUnavailable`.
 */
export class ConfigFingerprinter extends Context.Service<ConfigFingerprinter, {
  /**
   * Asked once for each change. What it gives is asked for every field that changes, by its path ("db.pool.max"), before any
   * value is shown: it answers with what makes the fingerprint of that field, or with nothing when its value is to stay in the
   * host. A fingerprint is up to 200 of the characters A-Z a-z 0-9 . _ : -. The value of a field that the change takes away is
   * `undefined`. The fingerprints of one change are made at the same time.
   */
  readonly forChange: (query: FingerprintQuery) => Effect.Effect<(path: string) => ((value: unknown) => Effect.Effect<string, ConfigFingerprintFailed>) | undefined, ConfigFingerprintFailed>
}>()("@bridger/core/ConfigFingerprinter") {}

/** A field that changes, and what it becomes. */
interface Entry { readonly path: string; readonly value: unknown }
/** Every field that differs, as "db.pool.max", and what it becomes; under "" the whole value, when no field of it accounts for the difference. */
export const changesBetween = (before: unknown, after: unknown, at = ""): ReadonlyArray<Entry> => {
  if (Equal.equals(before, after)) return []
  const hasFields = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && (at === "" || Array.isArray(x) || Object.getPrototypeOf(x) === Object.prototype)
  const changes = hasFields(before) && hasFields(after) ? [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((name) => changesBetween(before[name], after[name], at === "" ? name : `${at}.${name}`)) : []
  return changes.length > 0 ? changes : [{ path: at, value: after }]
}
const isPlain = (x: unknown): x is Readonly<Record<string, unknown>> => typeof x === "object" && x !== null && !Array.isArray(x)
/** The fields of a configuration as the caller gave it, which nobody has decoded: the top ones, and none of what is no object. */
export const fieldsOf = (raw: unknown): ReadonlyArray<Entry> => isPlain(raw) ? Object.entries(raw).map(([path, value]) => ({ path, value })) : []
/** What a record says of a change that is dropped: its fields go back to what they were, so the fingerprints are those of the one that `stays`. */
export const takenBack = (dropped: ConfigChange | undefined, stays: ConfigChange | undefined): ConfigChange | undefined => {
  const paths = dropped?.paths, fingerprints = stays?.fingerprints?.filter(({ path }) => paths?.includes(path))
  return paths && { paths, ...only("fingerprints", fingerprints?.length ? fingerprints : undefined) }
}

/** Not only of texts: the port may come from code that no compiler has checked. */
const isFingerprint = (given: unknown): given is string => typeof given === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(given)

/** What a record says of a change to the configuration, given what each changed field becomes. It never fails with a text of the port's. */
export const describeChange = (port: ConfigFingerprinter["Service"] | undefined, timeout: Duration.Duration, query: FingerprintQuery, entries: ReadonlyArray<Entry>): Effect.Effect<ConfigChange, ConfigFingerprintUnavailable> => {
  const paths = [...new Set(entries.map(({ path }) => path))]
  if (!port || paths.length === 0) return Effect.succeed({ paths })
  const refused = (why: string) => Effect.fail(new ConfigFingerprintUnavailable({ operation: query.operation, message: `configuration fingerprints unavailable: ${why}` }))
  const answer = detached(() => Effect.gen(function* () {
    const makerFor = yield* port.forChange({ ...query }), makers = new Map(paths.map((path) => [path, makerFor(path)]))
    const chosen = entries.flatMap(({ path, value }) => {
      const make = makers.get(path)
      return make ? [{ path, value, make }] : []
    })
    if (chosen.length === 0) return { paths }
    // A field "a.b" beside a field "b" of "a": a fingerprint could stand for either.
    if (new Set(chosen.map(({ path }) => path)).size < chosen.length) return yield* refused("ambiguous paths")
    // All at once, so that a port which asks a remote signer waits for it once, and can put the fields in one request.
    const fingerprints = yield* Effect.forEach(chosen, ({ make, path, value }) => Effect.suspend(() => make(copied(value))).pipe(
      // One that dies refuses the call; it is no defect of the host's.
      Effect.catchDefect(() => refused("defect")),
      Effect.flatMap((fingerprint) => isFingerprint(fingerprint) ? Effect.succeed({ path, fingerprint }) : refused("malformed answer"))), { concurrency: "unbounded" })
    return { paths, fingerprints }
  // It sees values, so it does not learn whose they are.
  })).pipe(Effect.provideService(CurrentActor, Actor.unattributed), Effect.provideService(CurrentAnnotations, Annotations.empty), CurrentCorrelation.with(""))
  return Effect.flatMap(Effect.timeoutOption(answer, timeout), (ended): Effect.Effect<ConfigChange, ConfigFingerprintUnavailable> => {
    if (Option.isNone(ended)) return refused("timeout")
    if (Exit.isSuccess(ended.value)) return Effect.succeed(ended.value.value)
    const error = Option.getOrUndefined(Exit.findErrorOption(ended.value))
    return error instanceof ConfigFingerprintUnavailable ? Effect.fail(error) : refused(error instanceof ConfigFingerprintFailed ? error._tag : "defect")
  }).pipe(Effect.tapError(({ message }) => Effect.logError(`Bridger: ${query.operation} ${query.target.id}@${query.target.realm}: ${message}`)))
}
