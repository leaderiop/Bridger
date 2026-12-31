---------------------------- MODULE StopProtocol ----------------------------
(* How plugins stop while they are in use (behaviours 06, 08 and 09; ADR-BR-038): INV-BR-005, 006, 017 and 030.        *)
(* What it leaves out, and what it takes for granted, is in README.md beside this. It evidences no requirement. *)
(* One change under the lock of `Revisions` is one action. The name after each action is where packages/core/src has it. *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Plugins,
  Uses,      \* [Plugins -> SUBSET Plugins]: what each captures when its build begins. No cycles (INV-BR-002)
  Leases,
  On,        \* [Leases -> SUBSET Plugins]: what each is taken on
  By,        \* [Leases -> Plugins \cup {None}]: whose code holds it
  Calls,
  Asks,      \* What a call may ask for: a set of [target, op, mode]
  MaxRuns,   \* Of each plugin
  Mutant,    \* "none", or the guard that is left out, to show that the properties need it
  None

VARIABLES
  phase,     \* `Status`; "rest" is every state without a run
  want,      \* What a plugin at rest is to do: "on" starts when it can, "failed" waits for a call, "gone" is not installed
  drive,     \* `Stopping.drive`: a call, "own" (`alone`), or "host" (the close)
  awaited,   \* `awaitedBy`: the call that waits for a build to end
  stage,     \* How far the stop of a plugin that is "ending" has come (`stopOnce`): 1, its dependents have closed; 2, its leases have ended too
  runs,
  lease,     \* "held"; "revoked", while its finalizers run; "escaped", only in a mutant: released while they still run
  inRun,     \* The run of `By[l]` that took the lease has not ended
  call,      \* "asked", "waiting", "expired" (its limit has passed, and nothing was decided yet), "done"
  ask,
  host

vars == <<phase, want, drive, awaited, stage, runs, lease, inRun, call, ask, host>>

NoAsk == [target |-> None, op |-> None, mode |-> None]
Drives == Calls \cup {"own", "host", None}

TypeOK ==
  /\ phase \in [Plugins -> {"rest", "building", "clearing", "active", "draining", "parked", "ending", "closing"}]
  /\ want \in [Plugins -> {"on", "failed", "gone"}]
  /\ drive \in [Plugins -> Drives]
  /\ awaited \in [Plugins -> Calls \cup {None}]
  /\ stage \in [Plugins -> 0..2]
  /\ runs \in [Plugins -> 0..MaxRuns]
  /\ lease \in [Leases -> {"free", "held", "revoked", "escaped"}]
  /\ inRun \in [Leases -> BOOLEAN]
  /\ call \in [Calls -> {"idle", "asked", "waiting", "expired", "done"}]
  /\ ask \in [Calls -> Asks \cup {NoAsk}]
  /\ host \in {"open", "closing"}

Init ==
  /\ phase = [p \in Plugins |-> "rest"]
  /\ want = [p \in Plugins |-> "on"]
  /\ drive = [p \in Plugins |-> None]
  /\ awaited = [p \in Plugins |-> None]
  /\ stage = [p \in Plugins |-> 0]
  /\ runs = [p \in Plugins |-> 0]
  /\ lease = [l \in Leases |-> "free"]
  /\ inRun = [l \in Leases |-> FALSE]
  /\ call = [c \in Calls |-> "idle"]
  /\ ask = [c \in Calls |-> NoAsk]
  /\ host = "open"

-----------------------------------------------------------------------------
(* Questions, as Registration.ts and Resolver.ts answer them *)

HasRun(p) == phase[p] # "rest"                                          \* runOf
CanReturn(p) == phase[p] \in {"draining", "parked"}                     \* canReturn
Stopping(p) == phase[p] \in {"draining", "parked", "ending", "closing"}
Dependents(p) == {d \in Plugins : p \in Uses[d] /\ HasRun(d)}           \* dependentsOf
ProvidersActive(p) == \A q \in Uses[p] : phase[q] = "active"            \* lossOf: "none"
Target(d) == IF d \in Calls THEN ask[d].target ELSE None

(* pendingOf: the operation in flight on `p` *)
Pending(p) ==
  IF awaited[p] # None THEN awaited[p]
  ELSE IF Stopping(p) /\ drive[p] \in Calls /\ Target(drive[p]) = p THEN drive[p] ELSE None

RECURSIVE Closure(_, _)
Closure(S, next) == LET T == S \cup UNION {next[p] : p \in S} IN IF T = S THEN S ELSE Closure(T, next)
GoingWith(p) == Closure({p}, [x \in Plugins |-> Dependents(x)])                                \* goingWith
ActiveDependents(p) == {d \in Dependents(p) : phase[d] = "active"}
StopsWith(p) == Closure({p}, [x \in Plugins |-> ActiveDependents(x)])                          \* cascade

Registered(l) == lease[l] \in {"held", "revoked"}                       \* It is in `Held.leases`
InUse(l) == lease[l] # "free"
LeasesOn(p) == {l \in Leases : Registered(l) /\ p \in On[l]}

(* heldUpBy, for the leases on `p` when `all` goes: one held by a run that closes before `p` does not count *)
GoesWithItsHolder(l, p, all) == By[l] # None /\ inRun[l] /\ By[l] \in all /\ p \notin GoingWith(By[l])
Holding(p, all) == {l \in LeasesOn(p) : ~GoesWithItsHolder(l, p, all)}
HeldUp(target) == LET all == GoingWith(target) IN
  \E p \in all : phase[p] \in {"building", "clearing", "ending", "closing"} \/ (CanReturn(p) /\ Holding(p, all) # {})

Settled(d) == d \in Calls /\ call[d] = "done"
IsDraining(c) == call[c] # "done" /\ phase[Target(c)] = "draining" /\ drive[Target(c)] = c   \* isDraining

-----------------------------------------------------------------------------
(* Builds.ts *)

Start(p) ==                                                             \* startReady
  /\ phase[p] = "rest" /\ want[p] = "on" /\ host = "open" /\ runs[p] < MaxRuns /\ ProvidersActive(p)
  /\ phase' = [phase EXCEPT ![p] = "building"]
  /\ runs' = [runs EXCEPT ![p] = @ + 1]
  /\ UNCHANGED <<want, drive, awaited, stage, lease, inRun, call, ask, host>>

Unwanted(p) == host = "closing" \/ awaited[p] # None \/ ~ProvidersActive(p)   \* unwantedOf

Built(p) ==                                                             \* publishBuilt, verdictOnBuild, joinStop
  /\ phase[p] = "building"
  /\ LET lost == {q \in Uses[p] : phase[q] # "active"} IN
     IF ~Unwanted(p) THEN
       /\ phase' = [phase EXCEPT ![p] = "active"]
       /\ UNCHANGED drive
     ELSE IF host = "open" /\ awaited[p] = None /\ \A q \in lost : CanReturn(q) THEN
       \E q \in lost :
         /\ phase' = [phase EXCEPT ![p] = phase[q]]
         /\ drive' = [drive EXCEPT ![p] = drive[q]]
     ELSE
       /\ phase' = [phase EXCEPT ![p] = "closing"]
       /\ drive' = [drive EXCEPT ![p] = "own"]
  /\ UNCHANGED <<want, awaited, stage, runs, lease, inRun, call, ask, host>>

BuildFails(p) ==                                                        \* clearFailed
  /\ phase[p] = "building"
  /\ phase' = [phase EXCEPT ![p] = "clearing"]
  /\ want' = [want EXCEPT ![p] = IF Unwanted(p) THEN @ ELSE "failed"]
  /\ UNCHANGED <<drive, awaited, stage, runs, lease, inRun, call, ask, host>>

Breaks(p) ==                                                            \* breakDown, stopItself: nobody could undo this stop
  /\ phase[p] = "active"
  /\ LET S == StopsWith(p) IN
     /\ phase' = [x \in Plugins |-> IF x \in S THEN "ending" ELSE phase[x]]
     /\ drive' = [x \in Plugins |-> IF x \in S THEN "own" ELSE drive[x]]
  /\ want' = [want EXCEPT ![p] = "failed"]
  /\ UNCHANGED <<awaited, stage, runs, lease, inRun, call, ask, host>>

-----------------------------------------------------------------------------
(* Lease.ts. None of this takes the lock *)

Take(l) ==                                                              \* admit, take
  /\ lease[l] = "free" /\ host = "open"
  /\ \A p \in On[l] : phase[p] = "active"
  /\ By[l] # None => HasRun(By[l])
  /\ lease' = [lease EXCEPT ![l] = "held"]
  /\ inRun' = [inRun EXCEPT ![l] = By[l] # None]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, runs, call, ask, host>>

Freed(l) ==
  /\ lease' = [lease EXCEPT ![l] = "free"]
  /\ inRun' = [inRun EXCEPT ![l] = FALSE]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, runs, call, ask, host>>

Release(l) == lease[l] = "held" /\ Freed(l)                             \* The work has ended by itself, finalizers included
Finalized(l) == lease[l] \in {"revoked", "escaped"} /\ Freed(l)         \* `leasing`: `Fiber.interrupt` has waited for the finalizers

Revoked(S) == lease' = [l \in Leases |-> IF l \in S /\ lease[l] = "held" THEN (IF Mutant = "early-release" THEN "escaped" ELSE "revoked") ELSE lease[l]]   \* revoke

-----------------------------------------------------------------------------
(* Operations.ts, Legality.ts *)

Ask(c) ==
  /\ call[c] = "idle" /\ host = "open"
  /\ \E a \in Asks : ask' = [ask EXCEPT ![c] = a]
  /\ call' = [call EXCEPT ![c] = "asked"]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, runs, lease, inRun, host>>

(* IN_FLIGHT: what `asked` does with the operation `first`, for these three *)
Meets(first, asked) ==
  CASE first = "remove"  -> IF asked = "remove" THEN "joins" ELSE "refused"
    [] first = "replace" -> IF asked = "restart" THEN "refused" ELSE "overtakes"
    [] first = "restart" -> IF asked = "restart" THEN "joins" ELSE "overtakes"

WantAfter(op) == IF op = "remove" THEN "gone" ELSE "on"
Ends(c) == call' = [call EXCEPT ![c] = "done"]

Decide(c) ==                                                            \* decide, verdictOn, byVerdict
  /\ call[c] = "asked"
  /\ LET p == ask[c].target
         op == ask[c].op
         first == Pending(p)
         met == IF first = None THEN "nobody" ELSE Meets(ask[first].op, op)
         resumed == /\ phase' = [phase EXCEPT ![p] = "draining"]        \* resume
                    /\ drive' = [drive EXCEPT ![p] = c]
                    /\ call' = [call EXCEPT ![c] = "waiting"]
                    /\ UNCHANGED <<want, awaited, stage>>
     IN
     IF host = "closing" \/ met = "refused" THEN
       Ends(c) /\ UNCHANGED <<phase, want, drive, awaited, stage>>
     ELSE IF phase[p] = "parked" THEN resumed
     \* It shares the outcome of the other, so it ends when that does.
     ELSE IF met = "joins" THEN Ends(c) /\ UNCHANGED <<phase, want, drive, awaited, stage>>
     ELSE IF met = "overtakes" THEN                                     \* takeOver
       /\ drive' = [x \in Plugins |-> IF drive[x] = first /\ phase[x] # "parked" THEN c ELSE drive[x]]
       /\ awaited' = [x \in Plugins |-> IF awaited[x] = first THEN c ELSE awaited[x]]
       \* The stop begins again, as a fiber of its own.
       /\ stage' = [x \in Plugins |-> IF drive[x] = first THEN 0 ELSE stage[x]]
       /\ call' = [call EXCEPT ![c] = "waiting", ![first] = "done"]
       /\ UNCHANGED <<phase, want>>
     ELSE CASE phase[p] = "rest" ->
            /\ want' = [want EXCEPT ![p] = IF @ = "gone" THEN @ ELSE WantAfter(op)]
            /\ Ends(c) /\ UNCHANGED <<phase, drive, awaited, stage>>
       [] phase[p] \in {"building", "clearing"} ->                      \* awaitBuild
            /\ awaited' = [awaited EXCEPT ![p] = c]
            /\ call' = [call EXCEPT ![c] = "waiting"]
            /\ UNCHANGED <<phase, want, drive, stage>>
       [] phase[p] = "active" ->                                        \* beginStop
            /\ phase' = [x \in Plugins |-> IF x \in StopsWith(p) THEN "draining" ELSE phase[x]]
            /\ drive' = [x \in Plugins |-> IF x \in StopsWith(p) THEN c ELSE drive[x]]
            /\ call' = [call EXCEPT ![c] = "waiting"]
            /\ UNCHANGED <<want, awaited, stage>>
       \* "waits": a stop that is not an operation's own ends first, or is parked.
       [] OTHER -> FALSE
  /\ UNCHANGED <<runs, lease, inRun, ask, host>>

-----------------------------------------------------------------------------
(* Stops.ts: first all that stops for a call drains, and nothing closes *)

(* endAll, under the lock: from here on nothing of it can be undone *)
AllEnd(c) == LET all == GoingWith(Target(c)) IN
  /\ phase' = [p \in Plugins |-> IF p \in all /\ CanReturn(p) THEN "ending" ELSE phase[p]]
  /\ drive' = [p \in Plugins |->
       IF p \in all /\ CanReturn(p) /\ ~(phase[p] = "draining" /\ Target(drive[p]) \in all) THEN c ELSE drive[p]]

EndAll(c) ==                                                            \* endDrained
  /\ call[c] = "waiting" \/ (call[c] = "expired" /\ ask[c].mode = "revoke")
  /\ IsDraining(c) /\ ~HeldUp(Target(c))
  /\ AllEnd(c)
  /\ UNCHANGED <<want, awaited, stage, runs, lease, inRun, call, ask, host>>

Expire(c) ==                                                            \* drain: `flight.expiry`
  /\ call[c] = "waiting" /\ IsDraining(c)
  /\ call' = [call EXCEPT ![c] = "expired"]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, runs, lease, inRun, ask, host>>

RevokeFor(c) ==                                                         \* drained(flight, true)
  /\ call[c] = "expired" /\ ask[c].mode = "revoke" /\ IsDraining(c)
  /\ LET all == GoingWith(Target(c)) IN \E p \in all :
       /\ CanReturn(p) /\ \E l \in Holding(p, all) : lease[l] = "held"
       /\ Revoked(Holding(p, all))
  /\ UNCHANGED <<phase, want, drive, awaited, stage, runs, inRun, call, ask, host>>

(* returnsWith, once `ph` is what the phases are: what comes back with `p` *)
RECURSIVE Back(_, _)
Back(S, ph) ==
  LET stays(d) == drive[d] \in Calls /\ Target(drive[d]) = d /\ ask[drive[d]].mode # "abort"
      more == {d \in Plugins \ S : ph[d] = "parked" /\ Uses[d] \cap S # {} /\ ~stays(d) /\ \A q \in Uses[d] : ph[q] = "active" \/ q \in S}
  IN IF more = {} THEN S ELSE Back(S \cup more, ph)

GiveUp(c) ==                                                            \* giveUp, park, verdictOnReturn, undo
  /\ call[c] = "expired" /\ ask[c].mode # "revoke"
  /\ LET p == Target(c)
         blind == Mutant = "blind-give-up"
         parked == [x \in Plugins |-> IF drive[x] = c /\ (phase[x] = "draining" \/ (blind /\ Stopping(x))) THEN "parked" ELSE phase[x]]
         back == IF ask[c].mode = "abort" /\ ProvidersActive(p) THEN Back({p}, parked) ELSE {}
     IN
     IF ~blind /\ ~IsDraining(c) THEN
       call' = [call EXCEPT ![c] = "waiting"] /\ UNCHANGED <<phase, drive>>
     ELSE IF ~blind /\ ~HeldUp(p) THEN
       call' = [call EXCEPT ![c] = "waiting"] /\ AllEnd(c)
     ELSE
       /\ phase' = [x \in Plugins |-> IF x \in back THEN "active" ELSE parked[x]]
       /\ drive' = [x \in Plugins |-> IF x \in back THEN None ELSE drive[x]]
       /\ Ends(c)
  /\ UNCHANGED <<want, awaited, stage, runs, lease, inRun, ask, host>>

Abort(p) ==                                                             \* Operations.ts: abort, verdictOnAbort
  /\ phase[p] = "parked" /\ Pending(p) # None /\ ProvidersActive(p) /\ host = "open"
  /\ LET back == Back({p}, phase) IN
     /\ phase' = [x \in Plugins |-> IF x \in back THEN "active" ELSE phase[x]]
     /\ drive' = [x \in Plugins |-> IF x \in back THEN None ELSE drive[x]]
  /\ UNCHANGED <<want, awaited, stage, runs, lease, inRun, call, ask, host>>

-----------------------------------------------------------------------------
(* Stops.ts: then each closes after what depends on it *)

IsEnding(p) == phase[p] = "ending" /\ ~Settled(drive[p])

TakeAlong(d) ==                                                         \* awaitDependent, leftToTake, takeAlong
  /\ Mutant # "no-take-along"
  /\ phase[d] = "parked" \/ (phase[d] = "draining" /\ Target(drive[d]) # d)
  /\ \E p \in Uses[d] :
       /\ IsEnding(p) /\ stage[p] = 0
       /\ drive' = [drive EXCEPT ![d] = drive[p]]
  /\ phase' = [phase EXCEPT ![d] = "ending"]
  /\ UNCHANGED <<want, awaited, stage, runs, lease, inRun, call, ask, host>>

RevokeDependent(d) ==                                                   \* awaitDependent, within: the limit of the provider's stop
  /\ phase[d] = "draining" /\ \E p \in Uses[d] : IsEnding(p)
  /\ \E l \in LeasesOn(d) : lease[l] = "held"
  /\ Revoked(LeasesOn(d))
  /\ UNCHANGED <<phase, want, drive, awaited, stage, runs, inRun, call, ask, host>>

DependentsGone(p) ==                                                    \* stopOnce: alongside
  /\ IsEnding(p) /\ stage[p] = 0
  /\ Mutant = "no-dependents" \/ Dependents(p) = {}
  /\ stage' = [stage EXCEPT ![p] = 1]
  /\ UNCHANGED <<phase, want, drive, awaited, runs, lease, inRun, call, ask, host>>

RevokeEnding(p) ==                                                      \* stopOnce: within
  /\ IsEnding(p)
  /\ \E l \in LeasesOn(p) : lease[l] = "held"
  /\ Revoked(LeasesOn(p))
  /\ UNCHANGED <<phase, want, drive, awaited, stage, runs, inRun, call, ask, host>>

LeasesGone(p) ==                                                        \* stopOnce: noLeases
  /\ IsEnding(p) /\ stage[p] = 1
  /\ Mutant = "no-leases" \/ LeasesOn(p) = {}
  /\ stage' = [stage EXCEPT ![p] = 2]
  /\ UNCHANGED <<phase, want, drive, awaited, runs, lease, inRun, call, ask, host>>

BeginClose(p) ==                                                        \* stopOnce, under the lock: it asks neither question again
  /\ IsEnding(p) /\ stage[p] = 2
  /\ phase' = [phase EXCEPT ![p] = "closing"]
  /\ stage' = [stage EXCEPT ![p] = 0]
  /\ UNCHANGED <<want, drive, awaited, runs, lease, inRun, call, ask, host>>

Closed(p) ==                                                            \* close, ended, verdictOnEnd, fulfil
  /\ phase[p] \in {"closing", "clearing"}
  /\ LET c == Pending(p) IN
     /\ phase' = [phase EXCEPT ![p] = "rest"]
     /\ drive' = [drive EXCEPT ![p] = None]
     /\ awaited' = [awaited EXCEPT ![p] = None]
     /\ want' = [want EXCEPT ![p] = IF host = "closing" THEN "gone" ELSE IF c = None THEN @ ELSE WantAfter(ask[c].op)]
     /\ call' = IF c = None THEN call ELSE [call EXCEPT ![c] = "done"]
     \* Work that the plugin has let loose may outlive it, with its lease.
     /\ inRun' = [l \in Leases |-> inRun[l] /\ By[l] # p]
  /\ UNCHANGED <<stage, runs, lease, ask, host>>

HostCloses ==                                                           \* Close.ts: stopAll; Stops.ts: closeDown, verdictOnClose
  /\ host = "open"
  /\ host' = "closing"
  /\ phase' = [p \in Plugins |-> IF phase[p] \in {"active", "draining", "parked", "ending"} THEN "ending" ELSE phase[p]]
  /\ drive' = [p \in Plugins |-> IF phase[p] = "active" \/ Stopping(p) THEN "host" ELSE drive[p]]
  /\ want' = [p \in Plugins |-> IF phase[p] = "rest" THEN "gone" ELSE want[p]]
  /\ stage' = [p \in Plugins |-> 0]
  /\ call' = [c \in Calls |-> IF \E p \in Plugins : Pending(p) = c \/ (Stopping(p) /\ drive[p] = c) THEN "done" ELSE call[c]]
  /\ UNCHANGED <<awaited, runs, lease, inRun, ask>>

-----------------------------------------------------------------------------

HostStep ==
  \/ \E p \in Plugins : Start(p) \/ Built(p) \/ BuildFails(p) \/ TakeAlong(p) \/ RevokeDependent(p) \/ DependentsGone(p)
                        \/ RevokeEnding(p) \/ LeasesGone(p) \/ BeginClose(p) \/ Closed(p)
  \/ \E c \in Calls : Decide(c) \/ EndAll(c) \/ Expire(c) \/ RevokeFor(c) \/ GiveUp(c)
  \/ \E l \in Leases : Finalized(l)
Others ==
  \/ \E p \in Plugins : Breaks(p) \/ Abort(p)
  \/ \E l \in Leases : Take(l) \/ Release(l)
  \/ \E c \in Calls : Ask(c)
  \/ HostCloses
Next == HostStep \/ Others

Spec == Init /\ [][Next]_vars

(* A limit passes, a build and a close end, and so do the finalizers of a lease. Nobody has to release a lease. *)
Fairness ==
  /\ \A p \in Plugins :
       /\ WF_vars(Built(p) \/ BuildFails(p)) /\ WF_vars(TakeAlong(p)) /\ WF_vars(RevokeDependent(p)) /\ WF_vars(DependentsGone(p))
       /\ WF_vars(RevokeEnding(p)) /\ WF_vars(LeasesGone(p)) /\ WF_vars(BeginClose(p)) /\ WF_vars(Closed(p))
  /\ \A c \in Calls : WF_vars(Decide(c)) /\ WF_vars(EndAll(c)) /\ WF_vars(Expire(c)) /\ WF_vars(RevokeFor(c)) /\ WF_vars(GiveUp(c))
  /\ \A l \in Leases : WF_vars(Finalized(l))
FairSpec == Spec /\ Fairness

-----------------------------------------------------------------------------
(* Safety *)

(* INV-BR-006 *)
NoCloseUnderLease == \A p \in Plugins, l \in Leases : phase[p] = "closing" /\ p \in On[l] => ~InUse(l)
(* INV-BR-005 *)
DependentsCloseFirst == \A p \in Plugins : phase[p] = "closing" => Dependents(p) = {}
(* What is active has all that it uses, also after a stop was undone (BEH-BR-074) *)
ActiveHasProviders == \A p \in Plugins : phase[p] = "active" => ProvidersActive(p)
(* A call that waits is what something waits for: nobody forgets it (BEH-BR-073) *)
WaitingIsPending == \A c \in Calls : call[c] \in {"waiting", "expired"} => Pending(Target(c)) = c

(* BEH-BR-081 *)
AdmittedOnlyWhenActive == [][\A l \in Leases : lease[l] = "free" /\ lease'[l] # "free" => \A p \in On[l] : phase[p] = "active"]_vars
(* BEH-BR-074, 079: once a stop is final it is neither undone nor parked *)
FinalStaysFinal == [][\A p \in Plugins :
  /\ phase[p] = "ending" => phase'[p] \in {"ending", "closing"}
  /\ phase[p] = "closing" => phase'[p] \in {"closing", "rest"}]_vars

(* Liveness: INV-BR-017 and 030 *)
CallsEnd == \A c \in Calls : call[c] = "asked" ~> call[c] = "done"
EndingEnds == \A p \in Plugins : phase[p] = "ending" ~> phase[p] = "rest"
HostRests == host = "closing" ~> \A p \in Plugins : phase[p] = "rest"
=============================================================================
