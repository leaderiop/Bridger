import { Data, Deferred, Effect, Duration } from "effect"

export class LeaseClosed extends Data.TaggedError("LeaseClosed")<{}> {}
export class LeaseRevoked extends Data.TaggedError("LeaseRevoked")<{}> {}
export class DrainTimeout extends Data.TaggedError("DrainTimeout")<{ readonly holders: number }> {}
export class LeaseTimeout extends Data.TaggedError("LeaseTimeout")<{}> {}

/** Minimal Bridger-style lease: admit, count, drain (bounded), force. ~35 lines of custom code on Effect. */
export const makeLease = Effect.gen(function* () {
  const st = { open: true, holders: 0 }
  let idle = yield* Deferred.make<void>()
  const revoked = yield* Deferred.make<void>() // broadcast "force" signal
  const use = <A, E, R>(body: Effect.Effect<A, E, R>, opts?: { readonly timeout?: Duration.Input }) =>
    Effect.acquireUseRelease(
      Effect.suspend(() => st.open ? Effect.sync(() => { if (st.holders++ === 0) idle = Deferred.makeUnsafe<void>() }) : Effect.fail(new LeaseClosed())),
      () => {
        // raceFirst awaits the interrupted loser's finalizers (verified), so holder unwind completes before release
        const guarded = Effect.raceFirst(body, Deferred.await(revoked).pipe(Effect.andThen(Effect.fail(new LeaseRevoked()))))
        return opts?.timeout ? guarded.pipe(Effect.timeoutOrElse({ duration: opts.timeout, orElse: () => Effect.fail(new LeaseTimeout()) })) : guarded
      },
      () => Effect.suspend(() => (--st.holders === 0 ? Deferred.succeed(idle, void 0) : Effect.void)) // idle re-armed on 0->1 admission))
    )
  const drain = (timeout: Duration.Input) =>
    Effect.suspend(() => {
      st.open = false
      return st.holders === 0 ? Effect.void : Deferred.await(idle)
    }).pipe(Effect.timeoutOrElse({ duration: timeout, orElse: () => Effect.fail(new DrainTimeout({ holders: st.holders })) }))
  /** force: signal revocation, then wait until every holder has unwound (their finalizers have run). */
  const force = Effect.suspend(() => {
    st.open = false
    return Deferred.succeed(revoked, void 0).pipe(Effect.andThen(st.holders === 0 ? Effect.void : Deferred.await(idle)))
  })
  return { use, drain, force, holders: Effect.sync(() => st.holders) }
})
