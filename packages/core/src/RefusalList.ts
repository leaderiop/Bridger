// Which builds may not start, whatever starts them (references/core behaviour 28, BEH-BR-267; ADR-BR-053).
import { Context, Effect, Option } from "effect"
import { only } from "./internal/only.js"
import type * as Plugin from "./Plugin.js"
import { identified } from "./Telemetry.js"

export interface RefusalSubject {
  /** That of a child with the ids of its parents in front. */
  readonly id: string
  readonly realm: string
  readonly version?: string
  /** `meta.digest`, or what was given with a lazy definition. A list that goes by a signer or a statement has to find that by it. */
  readonly digest: string
}
export interface RefusalListShape {
  /** Why the plugin may not start. It is asked in the middle of a change, so it cannot wait: what it needs has to be there. One that throws has refused. */
  readonly refused: (subject: RefusalSubject) => Option.Option<string>
}
/**
 * Keeps a definition with a digest from starting: a call that would start it fails, and a plugin that the host itself would start is
 * `disabled`, for "refused-digest". It is asked each time, so it can change; but it stops nothing that runs, which is for `disable` and
 * `remove`. A definition without a digest is never refused: `BridgerOptions.requireDigest` lets none in.
 */
export class RefusalList extends Context.Service<RefusalList, RefusalListShape>()("@bridger/core/RefusalList") {}

/** A definition, under the id and in the realm in which it would start. */
export interface Startable { readonly def: Pick<Plugin.Declared, "id" | "meta">; readonly realm: string }
/** Why the list refuses it; nothing without a list or a digest. A list that is broken refuses. */
export const refusalOf = (list: RefusalListShape | undefined, { def: { id, meta }, realm }: Startable): string | undefined => {
  if (!list || meta?.digest === undefined) return undefined
  try {
    const answer: unknown = list.refused({ id, realm, ...only("version", meta.version), digest: meta.digest })
    if (!Option.isOption(answer)) return "policy-defect"
    if (Option.isNone(answer)) return undefined
    return typeof answer.value === "string" && answer.value !== "" ? answer.value : "policy-defect"
  } catch { return "policy-defect" }
}
/** What whoever asked for the start is told. */
export const refusedDigest = (reason: string) => `refused-digest: ${reason}`
export const logRefusal = ({ def: { id, meta }, realm }: Startable, reason: string) =>
  identified({ id, realm })(Effect.logWarning(`Bridger: the refusal list keeps plugin ${id} from starting, digest ${meta?.digest ?? "none"}: ${reason}`))
