// An entry that a companion adds to the call log, of what the host itself does not see (references/core BEH-BR-280).
import { Effect } from "effect"
import { InvalidCallEntry, type CallLogUnavailable, type EntryInfo, type OfferedCallEntry, type OnFailure } from "./CallLog.js"
import type { CallLogWriter, Told } from "./CallLogWriter.js"
import type { Consumer } from "./Interception.js"
import { only } from "./internal/only.js"

export interface OfferOptions {
  /** What becomes of the offer when the entry cannot be recorded. Default: what the log says. */
  readonly onFailure?: OnFailure
}
export type OfferCallEntry = (entry: OfferedCallEntry, options?: OfferOptions) => Effect.Effect<void, CallLogUnavailable | InvalidCallEntry>

const KINDS = ["crossing", "refusal", "revocation", "dispatch"] as const
const isText = (value: unknown) => typeof value === "string" && value !== ""
/** What is wrong with the part of its own that each kind has. */
const wrongIn = (entry: OfferedCallEntry): string | undefined => {
  switch (entry.kind) {
    case "crossing": {
      const { disclosed = [] } = entry.crossing
      return disclosed.every(isText) && new Set(disclosed).size === disclosed.length ? undefined : "a name in `disclosed` is empty, or there twice"
    }
    case "dispatch":
      if (!isText(entry.dispatch.command)) return "`command` is empty"
      return entry.outcome === "denied" || entry.outcome === "refused" ? "a dispatch that did not come about is a refusal" : undefined
    case "refusal": case "revocation": return undefined
  }
}
/** An offer may be written without the compiler. */
const problemOf = (entry: OfferedCallEntry): string | undefined => {
  if (!isText(entry.companion)) return "`companion` is empty"
  if (!KINDS.includes(entry.kind)) return `there is no kind ${JSON.stringify(entry.kind)}`
  const parts = KINDS.filter((kind) => Reflect.get(entry, kind) !== undefined)
  return parts.length === 1 && parts[0] === entry.kind ? wrongIn(entry) : `an entry of kind "${entry.kind}" has a part \`${entry.kind}\`, and no other`
}
/** The part alone: an offer can hold more than it should. */
const infoOf = (entry: OfferedCallEntry): EntryInfo => {
  switch (entry.kind) {
    case "crossing": return { kind: entry.kind, crossing: entry.crossing }
    case "refusal": return { kind: entry.kind, refusal: entry.refusal }
    case "revocation": return { kind: entry.kind, revocation: entry.revocation }
    case "dispatch": return { kind: entry.kind, dispatch: entry.dispatch }
  }
}

/** `consumer`: on whose behalf the fiber runs. */
export const makeOfferCallEntry = (log: CallLogWriter | undefined, consumer: Effect.Effect<Consumer>): OfferCallEntry => (entry, { onFailure } = {}) => Effect.gen(function* () {
  if (!log) return
  const problem = problemOf(entry)
  if (problem !== undefined) return yield* new InvalidCallEntry({ message: problem })
  const { callId, companion, durationMs, errorTag, member, outcome, serviceId, startedAt } = entry
  const told: Told = { ...infoOf(entry), ...only("callId", callId), ...only("member", member), ...only("errorTag", errorTag), consumer: entry.consumer ?? (yield* consumer), serviceId, outcome, origin: { companion } }
  const when = { ...only("startedAt", startedAt), ...only("durationMs", durationMs) }
  switch (onFailure ?? log.onFailure) {
    case "drop": return yield* log.offer(told, when)
    case "refuse": return yield* log.insist(told, when)
  }
})
