// What the host tells of names that may be misspelt and of plugins that do not get on: most of it only once `limits.stallWarning` has passed, as what is missing may still come (references/core behaviours 13, 17, 19, 27 and 28).
import { type Duration, Effect, type Scope } from "effect"
import type { Arrangement } from "./Arrangement.js"
import { declaredTo, isMeantBy } from "./Audience.js"
import { madeRegistries } from "./internal/contributors.js"
import { isLazy } from "./Plugin.js"
import { isOpen, type Realm } from "./Realm.js"
import { isUp, nameOf, type Activation, type Owner, type Registration, type Status } from "./Registration.js"
import { blockersOf, familyOf, isClosing, isInstalled, missing, unprovidedIn, type Registry } from "./Resolver.js"
import type { Revisions, Writer } from "./Revisions.js"
import { identified } from "./Telemetry.js"
import { about } from "./Transitions.js"
import { serviceIdsOf } from "./Wrapping.js"

export interface LateWarnings {
  /** Part of every change: looks after a plugin in the state it has just come to, for as long as it stays in that. */
  readonly follows: (w: Writer, r: Registration, status: Status) => void
  /** Looks after what was given for this realm when it was opened, or for the whole host. */
  readonly opened: (realm?: Realm) => Effect.Effect<void>
}

/** What its manifest says that it adds, and it has not: such as one for a registry whose name is misspelt, which nobody would hear of. */
const contributionsMissing = ({ registration: { def }, running }: Owner) =>
  (def.manifest?.contributions ?? []).filter((declared) => !Array.from(running.contributions).some(({ id, registry }) => id === declared.id && registry === declared.registry)).map(({ id, registry }) => ({ registry, id }))
/** What the code of a lazy plugin takes part in and its manifest does not say: while the plugin sleeps nobody would know, and a rule of it be passed over. */
const undeclaredBy = ({ registration: r, running: { contributions, listeners } }: Owner): ReadonlyArray<string> => {
  if (!isLazy(r.def)) return []
  return [...new Set([
    // An `emit` asks nobody for an answer, and a plugin may do without those that come while it sleeps.
    ...[...listeners].filter(({ key }) => key.mode !== "emit" && !isMeantBy(r, key.id)).map(({ key }) => `event ${key.id} in activation or listens`),
    ...[...contributions].filter(({ id, registry }) => declaredTo(r, registry, id).length === 0).map(({ id, registry }) => `${id} of registry ${registry} in contributions`)
  ])]
}
/** The registries among these that nobody has made. */
const unmadeOf = (named: ReadonlyArray<{ readonly registry: string }>) => [...new Set(named.map(({ registry }) => registry))].filter((name) => !madeRegistries.has(name))
/** What was given with its installation to wrap services that neither it nor a child of it uses: a name that is not the right one protects nothing. */
const wrapsNothing = (registry: Registry) => ({ registration: r }: Owner): ReadonlyArray<string> => {
  const used = new Set(familyOf(registry, r).flatMap(({ def }) => [...def.requires, ...def.optional ?? []]).map(({ key }) => key))
  // Those that its parent passes on may be for another child.
  const passedOn = r.parent?.registration.policy.mandatoryInterceptions ?? []
  const given = [...(r.interceptions.source === "install" ? r.interceptions.list : []), ...r.policy.mandatoryInterceptions.filter((x) => !passedOn.includes(x))]
  return [...new Set(given.map(({ key }) => key.key))].filter((key) => !used.has(key))
}

export const makeLateWarnings = ({ after, arrange, registry, revisions, scope }: {
  readonly after: Duration.Input | "never"
  /** That of the whole host. */
  readonly arrange: ReadonlyArray<Arrangement>
  readonly registry: Registry
  readonly revisions: Pick<Revisions, "report">
  /** No timer outlives it. */
  readonly scope: Scope.Scope
}): LateWarnings => {
  type Look = (w: Writer) => void
  /** A host that closes takes everything away: what is missing then says nothing. Its scope may stay open for long after a `shutdown`. */
  const now = (look: Look) => revisions.report((w) => { if (!isClosing(registry)) look(w) })
  /** `look` finds out for itself whether there still is something to tell. */
  const later = (look: Look) => after === "never" ? Effect.void : now(look).pipe(Effect.delay(after), Effect.forkIn(scope), Effect.asVoid)
  const warn = (w: Writer, r: Registration, message: string) => { w.after(identified(nameOf(r))(Effect.logWarning(message))) }

  /** That it has not left the state since, not even to come back to it. */
  const isStill = (r: Registration, status: Status) => isInstalled(registry, r) && r.status === status
  const stalled = (r: Registration, status: Status) => later((w) => {
    if (isStill(r, status)) w.event({ type: "plugin-stalled", ...about(r), missingServiceIds: missing(registry, r.realm, r.def), waitsFor: blockersOf(registry, r) })
  })
  /** It shows nowhere, and nothing that needs the entry starts it. */
  const sleeps = (r: Registration, status: Status) => {
    const unmade = () => unmadeOf(r.def.manifest?.contributions ?? [])
    return unmade().length === 0 ? Effect.void : later((w) => {
      const names = isStill(r, status) ? unmade() : []
      if (names.length > 0) warn(w, r, `Bridger: plugin ${r.def.id} sleeps, and its manifest declares contributions to ${names.join(", ")}, which nobody has made so far: is the name the right one?`)
    })
  }

  /** Tells once of each run what it lacks when it comes up, and still does at the look. One whose stop was undone comes up again, as the same run: that gives it another look, and not another warning. */
  const onceARun = <X>(looks: typeof later, lackedBy: (owner: Owner) => ReadonlyArray<X>, tell: (w: Writer, r: Registration, lacked: ReadonlyArray<X>) => void) => {
    const told = new WeakSet<Activation>()
    return (owner: Owner) => lackedBy(owner).length === 0 ? Effect.void : looks((w) => {
      const lacked = isUp(owner) && !told.has(owner.running) ? lackedBy(owner) : []
      if (lacked.length === 0) return
      told.add(owner.running)
      tell(w, owner.registration, lacked)
    })
  }
  const ofRuns = [
    onceARun(later, contributionsMissing, (w, r, contributions) => { w.event({ type: "contributions-missing", ...about(r), contributions }) }),
    // What the code takes part in is known once it is up.
    onceARun(now, undeclaredBy, (w, r, undeclared) => { warn(w, r, `Bridger: the manifest of plugin ${r.def.id} lacks ${undeclared.join(", ")}: while the plugin sleeps it is passed over there`) }),
    onceARun(later, wrapsNothing(registry), (w, r, unused) => { warn(w, r, `Bridger: plugin ${r.def.id} was installed with an interception for ${unused.join(", ")}, which neither it nor a child of it uses: is the key the right one?`) })
  ]

  /** One for a misspelt registry arranges nothing, and one for a misspelt service changes or protects nothing: nobody would hear of it. */
  const opened: LateWarnings["opened"] = (realm) => {
    const { interceptions, mandatoryInterceptions } = realm ?? registry, arranged = realm ? realm.arrange : arrange
    const given = [{ kind: "a mandatory interception", serviceIds: serviceIdsOf(mandatoryInterceptions) }, { kind: "an interception", serviceIds: serviceIdsOf(interceptions) }]
    return [...arranged, ...given.flatMap(({ serviceIds }) => serviceIds)].length === 0 ? Effect.void : later((w) => {
      // It never opens again, and needs none of it any more.
      if (realm && !isOpen(realm)) return
      for (const { kind, serviceIds } of given) {
        const unprovided = unprovidedIn(registry, serviceIds, realm)
        if (unprovided.length > 0) w.after(Effect.logWarning(`Bridger: ${kind} ${realm ? `of realm ${realm.id}` : "of the host"} is for ${unprovided.join(", ")}, which nobody provides: is the key the right one?`))
      }
      const unmade = unmadeOf(arranged)
      if (unmade.length > 0) w.after(Effect.logWarning(`Bridger: \`arrange\` names ${unmade.join(", ")}, a registry that nobody has made so far: is the name the right one?`))
    })
  }

  return {
    follows: (w, r, status) => {
      switch (status.state) {
        case "waiting": return w.after(stalled(r, status))
        case "dormant": return w.after(sleeps(r, status))
        case "active": {
          const { running } = status
          // It reported itself broken before it was up: it is stopped at once.
          if (!running.signal) for (const looksAfter of ofRuns) w.after(looksAfter({ registration: r, running }))
          return
        }
        case "starting": case "stopping": case "failed": case "disabled": return
      }
    },
    opened
  }
}
