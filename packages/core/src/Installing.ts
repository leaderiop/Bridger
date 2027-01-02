// The one way in for a plugin: all that lies between a definition, with where it is to go and on which terms, and its registration in one revision, or the reason why not (references/core behaviours 03 and 14, BEH-BR-018, 122, 263 and 267).
import { Effect, Option } from "effect"
import { decidedChild, type AccessPolicyShape } from "./AccessPolicy.js"
import type { Origin } from "./Attribution.js"
import type { Builds } from "./Builds.js"
import type { Configurations, Found } from "./Configuration.js"
import { ChildNotAllowed, Conflict, HostClosed, type ChildInstallError, type ConfigFingerprintUnavailable, type ConfigInvalid, type DefinitionError, type RealmRetiring } from "./Errors.js"
import type { HostLink } from "./HostLink.js"
import type { Interceptions } from "./Interception.js"
import { checkDefinition } from "./internal/definition.js"
import { only } from "./internal/only.js"
import { reasonOf } from "./Observation.js"
import type * as Plugin from "./Plugin.js"
import { policyWithin, type InstallPolicy, type Policy } from "./Policy.js"
import { realmNamed, whenOpen, type Realm } from "./Realm.js"
import { conflict, isOver, nameOf, type Own, type Owner, type Registration } from "./Registration.js"
import { refusalOf, refusedDigest, type RefusalListShape } from "./RefusalList.js"
import { checkInstall, isClosing, isInstalled, type Registry, type Site } from "./Resolver.js"
import type { Revisions, UnderLock, Writer } from "./Revisions.js"
import { identified } from "./Telemetry.js"
import type { Transitions } from "./Transitions.js"

/** What somebody installs, or a list. `E` is how that fails when its realm is gone. */
export interface Installation<E> {
  readonly def: Plugin.Installable
  readonly config: Own
  readonly disabled: boolean
  readonly realm: Effect.Effect<Realm, E>
  readonly interceptions: Interceptions
  readonly policy: Policy
  /** That of the `reconcile` that installs it. */
  readonly scope: string | undefined
}
/** What a run of a plugin mounts. */
export interface Mount {
  /** As the code of the parent calls it. The host lists it with the id of the parent in front. */
  readonly def: Plugin.Any
  readonly config: Own
  readonly disabled: boolean
  readonly owner: Owner
  readonly realm: string
  /** In place of those of the parent. */
  readonly interceptions: Interceptions | undefined
  /** What it adds to that of the parent. */
  readonly policy: InstallPolicy
  /** What the mount follows from, and its own record. */
  readonly cause: Origin
  readonly mounted: Origin
  /** Runs in the change that brings it, just before it is there. */
  readonly comes: (w: Writer, r: Registration) => void
}

type InstallRefused<E> = HostClosed | E | RealmRetiring | DefinitionError | ConfigInvalid
export interface Installing {
  /** Whether it could come now, for a call that is still to be approved or recorded, and what the records say of its configuration. */
  readonly check: <E>(coming: Installation<E>) => Effect.Effect<Found, InstallRefused<E> | ConfigFingerprintUnavailable>
  /** One that the refusal list keeps from starting comes in all the same, as `disabled`. */
  readonly install: <E>(coming: Installation<E>) => Effect.Effect<Registration, InstallRefused<E>>
  /** One that the refusal list keeps from starting stays out, as does one that its parent may not mount: `ChildNotAllowed`, which is told of besides. */
  readonly mount: (coming: Mount) => Effect.Effect<Registration, ChildInstallError>
}

/** The definition under the name that the host will know it by, and where it goes. */
interface Place extends Site { readonly def: Plugin.Installable }
/** What is asked of each that comes, and answered in its own way. */
interface Coming<E, F> extends Pick<Registration, "interceptions" | "policy" | "scope"> {
  /** Of a child. */
  readonly parent?: Registration["parent"]
  readonly config: Own
  readonly disabled: boolean
  /** Fails when whoever brings it cannot do so any more. */
  readonly place: Effect.Effect<Place, E>
  /** Once nothing is wrong with the definition. Asked once, in the step that brings it: it tells of a refusal. */
  readonly allowed: (under: UnderLock, place: Place) => Effect.Effect<void, F>
  readonly comes: Mount["comes"]
}

export const makeInstalling = ({ access, builds, configurations, link, refusalList, registry, revisions, transitions: { register, turnAway } }: {
  readonly access: AccessPolicyShape | undefined
  readonly refusalList: RefusalListShape | undefined
  readonly registry: Registry
  readonly revisions: Pick<Revisions, "between" | "locked">
  readonly transitions: Pick<Transitions, "register" | "turnAway">
  readonly builds: Pick<Builds, "firstStatus">
  readonly configurations: Pick<Configurations, "fits" | "ofInstall">
  readonly link: HostLink
}): Installing => {
  /** Where it can come as things are, or the first reason why it cannot (BEH-BR-018). */
  const placeOf = <E>(place: Effect.Effect<Place, E>, disabled: boolean) => Effect.suspend((): Effect.Effect<Place, HostClosed | E | DefinitionError> => isClosing(registry) ? Effect.fail(new HostClosed()) : Effect.flatMap(place, (place) => {
    const error = checkInstall(registry, place, place.def, disabled)
    return error ? Effect.fail(error) : Effect.succeed(place)
  }))
  const enter = <E, F>({ allowed, comes, config, disabled, interceptions, parent, place, policy, scope }: Coming<E, F>): Effect.Effect<Registration, HostClosed | E | DefinitionError | F | ConfigInvalid> => Effect.gen(function* () {
    const now = placeOf(place, disabled), { override } = config
    // Outside the lock, which it would hold up, and told last. It stays true, as the value and the definition do not change. What cannot come now is refused
    // now: to go on without having read would let it in unread if by then nothing else is wrong.
    const misfit = override === undefined ? Option.none() : yield* Effect.flatMap(revisions.between(() => now), ({ def, realm }) => Effect.option(Effect.flip(configurations.fits({ def, realm, link }, config))))
    return yield* revisions.locked((under) => Effect.gen(function* () {
      const there = yield* now, { def, realm } = there
      yield* allowed(under, there)
      if (Option.isSome(misfit)) return yield* misfit.value
      // What has waited for it is on its way from here on: also a lazy one starts for that in the same revision.
      return yield* under.commit((w) => Effect.sync(() => {
        const r: Registration = { def, realm, interceptions, policy, link, discardedFailures: 0, registeredAt: w.revision, ...only("parent", parent), ...only("scope", scope), ...only("override", override), status: builds.firstStatus(realm, def, disabled) }
        comes(w, r)
        register(w, r)
        return r
      }))
    }))
  })

  const installation = <E>({ def, realm }: Installation<E>): Effect.Effect<Place, E | RealmRetiring> => Effect.map(Effect.flatMap(realm, whenOpen), (realm) => ({ def, realm }))

  /** Whether the run may still mount something, and why not. */
  const mounting = (owner: Owner) => Effect.suspend((): Effect.Effect<void, HostClosed | Conflict> => {
    const { registration: parent, running } = owner
    if (!isOver(owner)) return Effect.void
    // One that is gone keeps the status of its last stop.
    const why = isInstalled(registry, parent) && parent.status.state === "stopping" && parent.status.running === running ? reasonOf(registry, parent, parent.status) : "activation-over"
    return Effect.fail(why === "shutdown" ? new HostClosed() : conflict(parent, { pending: why === "idle" || why === "refused-digest" ? "activation-over" : why }))
  })
  /** Why a plugin may not mount one that its code calls `id`, and the host `child`, if it may not. */
  const forbids = (owner: Owner, id: string, { def: child, realm }: Place): Effect.Effect<string | undefined> => {
    const { def: { manifest }, policy } = owner.registration
    if (!policy.allowChildren) return Effect.succeed("allowChildren: false")
    // One that says nothing of its children is held to nothing.
    if (manifest?.mounts && !manifest.mounts.includes(id)) return Effect.succeed("undeclared child")
    if (!access) return Effect.undefined
    const definition = { ...only("version", child.meta?.version), ...only("digest", child.meta?.digest) }
    return Effect.map(decidedChild(access, owner, { childId: child.id, childRealm: realm.id, definition }), (decision) => decision === "allow" ? undefined : decision.deny)
  }

  return {
    check: (coming) => Effect.flatMap(revisions.between(() => placeOf(installation(coming), coming.disabled)), ({ def, realm }) => configurations.ofInstall({ def, realm, link }, coming.config)),
    install: (coming) => {
      const { config, disabled, interceptions, policy, scope } = coming
      // The refusal list was asked before the gate, for whoever installs it; since then only its first state depends on that.
      return enter({ config, disabled, policy, ...only("scope", scope), interceptions: { source: "install", list: interceptions }, place: installation(coming), allowed: () => Effect.void, comes: () => {} })
    },
    mount: ({ cause, comes, config, def, disabled, interceptions, mounted, owner, policy, realm: into }) => {
      const parent = owner.registration
      return enter({
        config, disabled, comes, policy: policyWithin(parent.policy, policy), parent: { ...owner, mounted, bond: { state: "kept" } },
        interceptions: interceptions ? { source: "install", list: interceptions } : { source: "inherited", list: parent.interceptions.list },
        place: Effect.gen(function* () {
          yield* mounting(owner)
          const realm = yield* realmNamed(registry, into)
          // One of its own plugins may still mount what it needs to finish: that goes with it.
          if (realm !== parent.realm) yield* whenOpen(realm)
          // Before it is copied: a definition that is none may not even let itself be read.
          const invalid = checkDefinition(def)
          if (invalid) return yield* invalid
          return { def: { ...def, id: `${parent.def.id}/${def.id}` }, realm, parent: owner }
        }),
        allowed: Effect.fnUntraced(function* ({ report }, child) {
          const { def: named, realm } = child, forbidden = yield* forbids(owner, def.id, child), digest = forbidden === undefined ? refusalOf(refusalList, { def: named, realm: realm.id }) : undefined
          const reason = forbidden ?? (digest === undefined ? undefined : refusedDigest(digest))
          if (reason === undefined) return
          const parentId = nameOf(parent), childId = nameOf(child)
          yield* Effect.logWarning(`Bridger: plugin ${parentId.id} may not mount ${childId.id}`).pipe(identified(parentId))
          yield* report((w) => {
            if (digest !== undefined) turnAway(w, child, digest, cause)
            w.event({ type: "child-refused", plugin: parentId, childId })
          })
          return yield* new ChildNotAllowed({ parentId, childId, reason })
        })
      })
    }
  }
}
