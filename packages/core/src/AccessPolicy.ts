// Which plugin may listen, emit, contribute and mount, as the application decides (references/core behaviour 28, BEH-BR-264, 268 and 269; ADR-BR-043).
import { Context, Effect, Option, Predicate } from "effect"
import { AccessDenied } from "./Errors.js"
import type { EventMode } from "./internal/eventMode.js"
import { only } from "./internal/only.js"
import type { PluginPrincipal } from "./internal/principal.js"
import { acting, callingOwner, ownerOf, refOf } from "./Principal.js"
import { mayAct, type Owner } from "./Registration.js"
import type { PrincipalRef } from "./Snapshot.js"

/** What the manifest of a plugin says that it will do. What it leaves out is an empty list. */
export interface DeclaredAccess {
  readonly contributions: ReadonlyArray<{ readonly registry: string; readonly id: string }>
  /** The events that it listens to: those that start it, and `listens`. */
  readonly events: ReadonlyArray<string>
  readonly emits: ReadonlyArray<string>
  /** With the id of the plugin in front, as its children are installed. */
  readonly mounts: ReadonlyArray<string>
}
interface Asks {
  /** Who does it, to read and not to compare; absent for the application's own code. */
  readonly principal?: PrincipalRef
  /** Absent also for a plugin without a manifest. */
  readonly declared?: DeclaredAccess
}
export type AccessRequest =
  /** `origin` says where an event of a companion's bus comes from, in the words of that companion. "delivery": before one event goes to one who subscribed. */
  | Asks & { readonly kind: "listen"; readonly event: string; readonly style: "on" | "around" | "observe" | "subscribe" | "delivery"; readonly origin?: string }
  | Asks & { readonly kind: "emit"; readonly event: string; readonly mode: EventMode | "publish" }
  | Asks & { readonly kind: "contribute"; readonly registry: string; readonly id: string }
  /** `principal` is the parent, whoever calls `install`. */
  | Asks & { readonly kind: "child"; readonly principal: PrincipalRef; readonly childId: string; readonly childRealm: string; readonly definition: { readonly version?: string; readonly digest?: string } }
export type AccessDecision = "allow" | { readonly deny: string }
export interface AccessPolicyShape {
  /** Every dispatch waits for it, so it cannot wait itself: what it needs has to be there. One that throws has denied. */
  readonly decide: (request: AccessRequest) => AccessDecision
}
type Asked = AccessRequest extends infer T ? T extends AccessRequest ? Omit<T, keyof Asks> : never : never
/** What a bus of a companion asks, for events that the host does not see. */
export type CompanionAccessRequest =
  | { readonly kind: "listen"; readonly event: string; readonly style: "subscribe" | "delivery"; readonly origin?: string }
  | { readonly kind: "emit"; readonly event: string; readonly mode: "publish" }

const declaredBy = ({ registration: { def: { id, manifest } } }: Owner): DeclaredAccess | undefined => manifest && {
  contributions: (manifest.contributions ?? []).map(({ id, registry }) => ({ registry, id })),
  events: [...new Set([...(manifest.activation ?? []).flatMap((x) => x._tag === "OnEvent" ? [x.eventId] : []), ...manifest.listens ?? []])],
  emits: [...manifest.emits ?? []],
  mounts: (manifest.mounts ?? []).map((child) => `${id}/${child}`)
}
const asOwner = (owner: Owner) => ({ principal: refOf(owner.running.principal), ...only("declared", declaredBy(owner)) })

const subjectOf = (request: Asked): string => {
  switch (request.kind) {
    case "listen": case "emit": return request.event
    case "contribute": return `${request.registry}/${request.id}`
    case "child": return request.childId
  }
}
const DEFECT: AccessDecision = { deny: "policy-defect" }
/** A policy that is broken allows nothing. */
const decisionOf = ({ decide }: AccessPolicyShape, request: AccessRequest): AccessDecision => {
  try {
    const decision: unknown = decide(request)
    if (decision === "allow") return decision
    const reason = Predicate.hasProperty(decision, "deny") ? decision.deny : undefined
    return typeof reason === "string" && reason !== "" ? { deny: reason } : DEFECT
  } catch { return DEFECT }
}
/** The reason may be nobody's business but the caller's, so the log does not have it. */
const decided = (policy: AccessPolicyShape, request: AccessRequest): Effect.Effect<AccessDecision> => Effect.suspend((): Effect.Effect<AccessDecision> => {
  const decision = decisionOf(policy, request)
  if (decision === "allow") return Effect.succeed(decision)
  return Effect.as(Effect.logWarning(`Bridger: the access policy denies ${request.kind} ${subjectOf(request)}${request.principal ? ` to plugin ${request.principal.id}` : ""}`), decision)
})
/** Dies when the plugin for which the fiber runs may not do that. Without a policy it asks nothing. */
export const permitted = (policy: AccessPolicyShape | undefined, asked: Exclude<Asked, { readonly kind: "child" }>): Effect.Effect<void> => policy ? Effect.gen(function* () {
  const caller = yield* callingOwner, owner = caller && (yield* acting(caller)), decision = yield* decided(policy, { ...asked, ...(owner && asOwner(owner)) })
  if (decision !== "allow") return yield* Effect.die(new AccessDenied({ kind: asked.kind, subject: subjectOf(asked), ...(owner && { principal: owner.running.principal.id }), reason: decision.deny }))
}) : Effect.void
/** Whether `parent` may mount that plugin. */
export const decidedChild = (policy: AccessPolicyShape, parent: Owner, asked: Omit<Extract<Asked, { readonly kind: "child" }>, "kind">): Effect.Effect<AccessDecision> =>
  decided(policy, { ...asked, kind: "child", ...asOwner(parent) })

const isDeclared = (request: AccessRequest, declared: DeclaredAccess): boolean => {
  switch (request.kind) {
    case "listen": return declared.events.includes(request.event)
    case "emit": return declared.emits.includes(request.event)
    case "contribute": return declared.contributions.some(({ id, registry }) => id === request.id && registry === request.registry)
    case "child": return declared.mounts.includes(request.childId)
  }
}
const UNDECLARED = { listen: "undeclared listener", emit: "undeclared emit", contribute: "undeclared contribution", child: "undeclared mount" } as const

/**
 * Which plugin may listen to an event, dispatch one, add to a registry or mount a child. Provide it where the host is made, and also where
 * each `ContributionRegistry` is: one that is made without it asks nobody. There is none that allows all, as that would only look like a control.
 *
 * It holds for what goes through Bridger. Plugins are trusted code of one process: it does not keep one from what it can reach by itself.
 */
export class AccessPolicy extends Context.Service<AccessPolicy, AccessPolicyShape>()("@bridger/core/AccessPolicy") {
  /** Denies a plugin what its manifest does not say, and asks `inner` about all else. `withoutManifest` is for a plugin that has none. */
  static readonly declaredOnly = (inner: AccessPolicyShape, { withoutManifest }: { readonly withoutManifest: "allow" | "deny" }): AccessPolicyShape => ({
    decide: (request) => {
      const { declared, kind, principal } = request
      if (declared && !isDeclared(request, declared)) return { deny: `${UNDECLARED[kind]}: ${subjectOf(request)}` }
      return principal && !declared && withoutManifest === "deny" ? { deny: "no manifest" } : inner.decide(request)
    }
  })
  /**
   * For a bus that is not the host's, whose events the policy would not see otherwise. It answers for the plugin whose code the fiber runs, or for
   * `principal`, which such a bus has kept from the subscription; "principal-retired" when that run is over. Only the bus can keep to the answer: it fails with `AccessRefused`.
   */
  static readonly ask = (request: CompanionAccessRequest, { principal }: { readonly principal?: PluginPrincipal } = {}): Effect.Effect<AccessDecision> => Effect.gen(function* () {
    const owner = yield* principal ? ownerOf(principal) : callingOwner, policy = yield* Effect.serviceOption(AccessPolicy)
    if (owner && !mayAct(owner)) return { deny: "principal-retired" }
    return Option.isSome(policy) ? yield* decided(policy.value, { ...request, ...(owner && asOwner(owner)) }) : "allow"
  })
}
