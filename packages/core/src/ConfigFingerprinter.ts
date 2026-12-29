// The port that stands a string for a configuration value (references/core behaviour 22, step 4a of BEH-BR-188).
import { Context, Effect, Exit, Option, Schema, type Duration } from "effect"
import { Annotations, CurrentAnnotations } from "./Annotations.js"
import { Actor, CurrentActor, CurrentCorrelation } from "./Attribution.js"
import type { ConfigChange } from "./Audit.js"
import { ConfigFingerprintUnavailable } from "./Errors.js"
import { copied } from "./internal/copied.js"
import { present } from "./internal/present.js"
import { detached } from "./internal/detached.js"
import type { PluginId } from "./Snapshot.js"

export type Fingerprint = NonNullable<ConfigChange["fingerprints"]>[number]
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
  /** Which of the fields that change it wants to see. It gets the value of no other. */
  readonly select: (query: FingerprintQuery & { readonly paths: ReadonlyArray<string> }) => Effect.Effect<ReadonlyArray<string>, ConfigFingerprintFailed>
  /** One for each entry: up to 200 of the characters A-Z a-z 0-9 . _ : -. The value of a field that the change takes away is `undefined`. */
  readonly fingerprint: (query: FingerprintQuery & { readonly entries: ReadonlyArray<{ readonly path: string; readonly value: unknown }> }) => Effect.Effect<ReadonlyArray<Fingerprint>, ConfigFingerprintFailed>
}>()("@bridger/core/ConfigFingerprinter") {}

const FORMAT = /^[A-Za-z0-9._:-]{1,200}$/

/** What a record says of a change to the configuration, given what each changed field becomes. It never fails with a text of the port's. */
export const describeChange = (port: ConfigFingerprinter["Service"] | undefined, timeout: Duration.Duration, query: FingerprintQuery, entries: ReadonlyArray<{ readonly path: string; readonly value: unknown }>): Effect.Effect<ConfigChange, ConfigFingerprintUnavailable> => {
  const paths = [...new Set(entries.map(({ path }) => path))]
  if (!port || paths.length === 0) return Effect.succeed({ paths })
  const refused = (why: string) => Effect.fail(new ConfigFingerprintUnavailable({ operation: query.operation, message: `configuration fingerprints unavailable: ${why}` }))
  const answer = detached(() => Effect.gen(function* () {
    const selection = yield* port.select({ ...query, paths: [...paths] }), selected = new Set(selection)
    if (selected.size !== selection.length || selection.some((path) => !paths.includes(path))) return yield* refused("selection outside the changed paths")
    if (selected.size === 0) return { paths }
    const chosen = entries.filter(({ path }) => selected.has(path))
    // A field "a.b" beside a field "b" of "a": a fingerprint could stand for either.
    if (chosen.length !== selected.size) return yield* refused("ambiguous paths")
    const given = yield* port.fingerprint({ ...query, entries: chosen.map(({ path, value }) => ({ path, value: copied(value) })) })
    const byPath = new Map(given.map(({ fingerprint, path }) => [path, fingerprint]))
    if (given.length !== chosen.length || chosen.some(({ path }) => { const x: unknown = byPath.get(path); return typeof x !== "string" || !FORMAT.test(x) })) return yield* refused("malformed answer")
    return { paths, fingerprints: chosen.map(({ path }) => ({ path, fingerprint: present(byPath.get(path), "a fingerprint") })) }
  // It sees values, so it does not learn whose they are.
  })).pipe(Effect.provideService(CurrentActor, Actor.unattributed), Effect.provideService(CurrentAnnotations, Annotations.empty), CurrentCorrelation.with(""))
  return Effect.flatMap(Effect.timeoutOption(answer, timeout), (ended): Effect.Effect<ConfigChange, ConfigFingerprintUnavailable> => {
    if (Option.isNone(ended)) return refused("timeout")
    if (Exit.isSuccess(ended.value)) return Effect.succeed(ended.value.value)
    const error = Option.getOrUndefined(Exit.findErrorOption(ended.value))
    return error instanceof ConfigFingerprintUnavailable ? Effect.fail(error) : refused(error instanceof ConfigFingerprintFailed ? error._tag : "defect")
  }).pipe(Effect.tapError(({ message }) => Effect.logError(`Bridger: ${query.operation} ${query.target.id}@${query.target.realm}: ${message}`)))
}
