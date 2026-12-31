---------------------------- MODULE StopProtocol ----------------------------
(* How plugins stop while they are in use (behaviours 06, 08 and 09; ADR-BR-038): INV-BR-005, 006, 017 and 030.        *)
(* What it leaves out, and what it takes for granted, is in README.md beside this. It evidences no requirement. *)
(* One change under the lock of `Revisions` is one action. The name after each action is where packages/core/src has it. *)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Registration.ts: runOf, canReturn, isOver, verdictOnClose
   Resolver.ts: dependentsOf, lossOf, childrenOf, goingWith, fateOf
   Builds.ts: startReady, publishBuilt, clearFailed, breakDown, stopItself
   Ending.ts: unwantedOf, verdictOnBuild, verdictOnEnd
   Children.ts: mount, unmount, unmounted, dismiss
   Lease.ts: admit, take, leasing, noLeases, revoke
   Operations.ts: decide, byVerdict, abort, fulfil
   Legality.ts: verdictOn, verdictOnReturn, verdictOnAbort
   Stops.ts: cascade, joinStop, isDraining, drained, endDrained, endAll, takeAlong, drain, within, park, afterDrain, giveUp, leftToTake, awaitDependent
   Stops.ts: awaitChild, alongside, clear, stopOnce, ended, stop, giveUpOn, endUnborn, seeOff, undo, closeDown
   Close.ts: stopAll
   internal/rescued.ts: rescued *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Plugins,
  Uses,      \* [Plugins -> SUBSET Plugins]: what each captures when its build begins. No cycles (INV-BR-002)
  Mounts,    \* [Plugins -> Plugins \cup {None}]: the parent of each child (behaviour 14). No cycles, nor with `Uses`
  Leases,
  Endless,   \* SUBSET Leases: work that cannot be interrupted, or whose finalizers do not end
  On,        \* [Leases -> SUBSET Plugins]: what each is taken on
  By,        \* [Leases -> Plugins \cup {None}]: whose code holds it
  Calls,
  Asks,      \* What a call may ask for: a set of [target, op, mode]
  MaxRuns,   \* Of each plugin
  MaxDeaths, \* How many steps of the host may die, in all
  Mutant,    \* "none", or the guard that is left out, to show that the properties need it
  None

VARIABLES
  phase,     \* `Status`; "rest" is every state without a run
  want,      \* What a plugin at rest is to do: "on" starts when it can, "failed" waits for a call, "gone" is not installed
  drive,     \* `Stopping.drive`: a call, "own" (`alone`), or "host" (the close)
  awaited,   \* `awaitedBy`: the call that waits for a build to end
  stage,     \* How far the stop of a plugin that is "ending" has come (`stopOnce`): 1, its dependents have closed; 2, its leases have ended too.
             \* Of a run that was never active, before its scope closes (`endUnborn`): 3, its children are to be told; 4, they go.
             \* 5: its stop has died twice, and only waits for its leases (`atOnce`)
  bond,      \* Of a child: "none", it is not mounted; "kept"; "asked", its scope closes or `unmount` was called; "leaving", it is being removed
  runs,
  lease,     \* "held"; "revoked", while its finalizers run; "escaped", only in a mutant: released while they still run
  inRun,     \* The run of `By[l]` that took the lease has not ended
  deaths,
  died,      \* The stop of the plugin has died once, and has begun again
  drainDied, \* The same for the step that waits for all that a call stops to drain
  unattended,\* What waited to take the stop of a child along that is "leaving" has died (`seeOff`)
  call,      \* "asked", "waiting", "expired" (its limit has passed, and nothing was decided yet), "done"
  ask,
  host

vars == <<phase, want, drive, awaited, stage, bond, runs, lease, inRun, call, ask, host, deaths, died, drainDied, unattended>>

NoAsk == [target |-> None, op |-> None, mode |-> None]
Drives == Calls \cup {"own", "host", None}

TypeOK ==
  /\ phase \in [Plugins -> {"rest", "building", "clearing", "active", "draining", "parked", "ending", "closing"}]
  /\ want \in [Plugins -> {"on", "failed", "gone"}]
  /\ drive \in [Plugins -> Drives]
  /\ awaited \in [Plugins -> Calls \cup {None}]
  /\ stage \in [Plugins -> 0..5]
  /\ deaths \in 0..MaxDeaths /\ died \in [Plugins -> BOOLEAN] /\ drainDied \in [Calls -> BOOLEAN] /\ unattended \in [Plugins -> BOOLEAN]
  /\ bond \in [Plugins -> {"none", "kept", "asked", "leaving"}]
  /\ runs \in [Plugins -> 0..MaxRuns]
  /\ lease \in [Leases -> {"free", "held", "revoked", "escaped"}]
  /\ inRun \in [Leases -> BOOLEAN]
  /\ call \in [Calls -> {"idle", "asked", "waiting", "expired", "done"}]
  /\ ask \in [Calls -> Asks \cup {NoAsk}]
  /\ host \in {"open", "closing"}

Init ==
  /\ phase = [p \in Plugins |-> "rest"]
  /\ want = [p \in Plugins |-> IF Mounts[p] = None THEN "on" ELSE "gone"]
  /\ bond = [p \in Plugins |-> "none"]
  /\ drive = [p \in Plugins |-> None]
  /\ awaited = [p \in Plugins |-> None]
  /\ stage = [p \in Plugins |-> 0]
  /\ runs = [p \in Plugins |-> 0]
  /\ lease = [l \in Leases |-> "free"]
  /\ inRun = [l \in Leases |-> FALSE]
  /\ call = [c \in Calls |-> "idle"]
  /\ ask = [c \in Calls |-> NoAsk]
  /\ host = "open"
  /\ deaths = 0
  /\ died = [p \in Plugins |-> FALSE]
  /\ drainDied = [c \in Calls |-> FALSE]
  /\ unattended = [p \in Plugins |-> FALSE]

(* What every other action does with these: a stop that goes on under another drive is another fiber *)
Carries ==
  /\ died' = [p \in Plugins |-> died[p] /\ phase'[p] = "ending" /\ drive'[p] = drive[p]]
  /\ drainDied' = [c \in Calls |-> drainDied[c] /\ call'[c] # "done"]
  /\ unattended' = [p \in Plugins |-> unattended[p] /\ bond'[p] = "leaving"]
  /\ UNCHANGED deaths

-----------------------------------------------------------------------------
(* Questions, as Registration.ts and Resolver.ts answer them *)

HasRun(p) == phase[p] # "rest"                                          \* runOf
CanReturn(p) == phase[p] \in {"draining", "parked"}                     \* canReturn
Stopping(p) == phase[p] \in {"draining", "parked", "ending", "closing"}
IsOver(p) == phase[p] \notin {"building", "active"}                      \* isOver, for the run that mounted
Needs(p) == Uses[p] \cup ({Mounts[p]} \ {None})
Dependents(p) == {d \in Plugins : p \in Needs(d) /\ HasRun(d)}          \* dependentsOf
Lost(p) == {q \in Uses[p] : phase[q] # "active"} \cup {q \in {Mounts[p]} \ {None} : IsOver(q)}   \* lossOf
Installed(p) == HasRun(p) \/ want[p] # "gone"
Children(p) == {x \in Plugins : Mounts[x] = p /\ Installed(x)}         \* childrenOf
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

Fate(p) ==                                                              \* fateOf
  IF host = "closing" THEN "host-closes"
  ELSE IF Mounts[p] = None THEN "stays"
  ELSE IF bond[p] = "leaving" THEN "removed"
  ELSE IF ~IsOver(Mounts[p]) THEN "stays"
  ELSE IF CanReturn(Mounts[p]) THEN "parent-stops" ELSE "parent-ends"
IsGoing(p) == Fate(p) \in {"removed", "parent-ends"}
IsDeparting(p) == IsGoing(p) \/ Fate(p) = "parent-stops"
IsBoundToGo(p) == phase[p] \in {"rest", "parked"} /\ IsDeparting(p)

(* dropAtRest, for all in `S`: their children that hold nothing are gone at once *)
AtRestUnder(S) == {x \in Plugins : Mounts[x] \in S /\ phase[x] = "rest"}
Gone(X) ==
  /\ want' = [x \in Plugins |-> IF x \in X THEN "gone" ELSE want[x]]
  /\ bond' = [x \in Plugins |-> IF x \in X THEN "none" ELSE bond[x]]

Settled(d) == d \in Calls /\ call[d] = "done"
IsDraining(c) == call[c] # "done" /\ phase[Target(c)] = "draining" /\ drive[Target(c)] = c   \* isDraining

-----------------------------------------------------------------------------
(* Builds.ts *)

Start(p) ==                                                             \* startReady
  /\ phase[p] = "rest" /\ want[p] = "on" /\ host = "open" /\ runs[p] < MaxRuns /\ Lost(p) = {}
  /\ phase' = [phase EXCEPT ![p] = "building"]
  /\ runs' = [runs EXCEPT ![p] = @ + 1]
  /\ UNCHANGED <<want, drive, awaited, stage, bond, lease, inRun, call, ask, host>> /\ Carries

Unwanted(p) == Fate(p) \in {"host-closes", "removed"} \/ awaited[p] # None \/ Lost(p) # {}   \* unwantedOf
Unborn(p) == IF Children(p) = {} THEN 0 ELSE 3                          \* clear

Built(p) ==                                                             \* publishBuilt, verdictOnBuild, joinStop
  /\ phase[p] = "building"
  /\ IF ~Unwanted(p) THEN
       /\ phase' = [phase EXCEPT ![p] = "active"]
       /\ UNCHANGED <<drive, stage>>
     ELSE IF Fate(p) \notin {"host-closes", "removed"} /\ awaited[p] = None /\ \A q \in Lost(p) : CanReturn(q) THEN
       \E q \in Lost(p) :                                                \* Its children, which may be up already, stop with it
         /\ phase' = [x \in Plugins |-> IF x \in StopsWith(p) THEN phase[q] ELSE phase[x]]
         /\ drive' = [x \in Plugins |-> IF x \in StopsWith(p) THEN drive[q] ELSE drive[x]]
         /\ UNCHANGED stage
     ELSE
       /\ phase' = [phase EXCEPT ![p] = "closing"]
       /\ drive' = [drive EXCEPT ![p] = "own"]
       /\ stage' = [stage EXCEPT ![p] = Unborn(p)]
  /\ UNCHANGED <<want, awaited, bond, runs, lease, inRun, call, ask, host>> /\ Carries

BuildFails(p) ==                                                        \* clearFailed
  /\ phase[p] = "building"
  /\ phase' = [phase EXCEPT ![p] = "clearing"]
  /\ want' = [want EXCEPT ![p] = IF Unwanted(p) THEN @ ELSE "failed"]
  /\ stage' = [stage EXCEPT ![p] = Unborn(p)]
  /\ UNCHANGED <<drive, awaited, bond, runs, lease, inRun, call, ask, host>> /\ Carries

ClearBegins(p) ==                                                       \* endUnborn: clear, cascade
  /\ stage[p] = 3
  /\ stage' = [stage EXCEPT ![p] = 4]
  /\ LET S == IF host = "closing" THEN {} ELSE StopsWith(p) \ {p} IN
     /\ phase' = [x \in Plugins |-> IF x \in S THEN "ending" ELSE phase[x]]
     /\ drive' = [x \in Plugins |-> IF x \in S THEN "own" ELSE drive[x]]
     /\ Gone(IF host = "closing" THEN {} ELSE AtRestUnder(S \cup {p}))
  /\ UNCHANGED <<awaited, runs, lease, inRun, call, ask, host>> /\ Carries

ClearEnds(p) ==                                                         \* clear: alongside, awaitChild
  /\ stage[p] = 4
  /\ Mutant = "no-clear" \/ (Dependents(p) = {} /\ \A x \in Children(p) : phase[x] = "rest")
  /\ stage' = [stage EXCEPT ![p] = 0]
  /\ UNCHANGED <<phase, want, drive, awaited, bond, runs, lease, inRun, call, ask, host>> /\ Carries

Breaks(p) ==                                                            \* breakDown, stopItself: nobody could undo this stop
  /\ phase[p] = "active"
  /\ LET S == StopsWith(p) IN
     /\ phase' = [x \in Plugins |-> IF x \in S THEN "ending" ELSE phase[x]]
     /\ drive' = [x \in Plugins |-> IF x \in S THEN "own" ELSE drive[x]]
     /\ want' = [x \in Plugins |-> IF x = p THEN "failed" ELSE IF x \in AtRestUnder(S) THEN "gone" ELSE want[x]]
     /\ bond' = [x \in Plugins |-> IF x \in AtRestUnder(S) THEN "none" ELSE bond[x]]
  /\ UNCHANGED <<awaited, stage, runs, lease, inRun, call, ask, host>> /\ Carries

-----------------------------------------------------------------------------
(* Children.ts *)

Mount(p) ==                                                             \* mount
  /\ Mounts[p] # None /\ ~Installed(p) /\ host = "open" /\ ~IsOver(Mounts[p])
  /\ want' = [want EXCEPT ![p] = "on"]
  /\ bond' = [bond EXCEPT ![p] = "kept"]
  /\ UNCHANGED <<phase, drive, awaited, stage, runs, lease, inRun, call, ask, host>> /\ Carries

Unmount(p) ==                                                           \* unmount, or the scope that it was mounted in closes: unmounted
  /\ bond[p] = "kept"
  /\ bond' = [bond EXCEPT ![p] = "asked"]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, runs, lease, inRun, call, ask, host>> /\ Carries

Dismiss(p) ==                                                           \* dismiss, seeOff. Once its parent stops it waits for that
  /\ bond[p] = "asked" /\ Fate(p) = "stays"
  /\ LET S == IF phase[p] = "active" THEN StopsWith(p) ELSE {}
         X == AtRestUnder(S) \cup (IF phase[p] = "rest" THEN {p} ELSE {}) IN
     /\ phase' = [x \in Plugins |-> IF x \in S THEN "ending" ELSE phase[x]]
     /\ drive' = [x \in Plugins |-> IF x \in S THEN "own" ELSE drive[x]]
     /\ want' = [x \in Plugins |-> IF x \in X THEN "gone" ELSE want[x]]
     /\ bond' = [x \in Plugins |-> IF x \in X THEN "none" ELSE IF x = p THEN "leaving" ELSE bond[x]]
  /\ UNCHANGED <<awaited, stage, runs, lease, inRun, call, ask, host>> /\ Carries

-----------------------------------------------------------------------------
(* Lease.ts. None of this takes the lock *)

Take(l) ==                                                              \* admit, take
  /\ lease[l] = "free" /\ host = "open"
  /\ \A p \in On[l] : phase[p] = "active"
  /\ By[l] # None => HasRun(By[l])
  /\ lease' = [lease EXCEPT ![l] = "held"]
  /\ inRun' = [inRun EXCEPT ![l] = By[l] # None]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, bond, runs, call, ask, host>> /\ Carries

Freed(l) ==
  /\ lease' = [lease EXCEPT ![l] = "free"]
  /\ inRun' = [inRun EXCEPT ![l] = FALSE]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, bond, runs, call, ask, host>> /\ Carries

Release(l) == lease[l] = "held" /\ Freed(l)                             \* The work has ended by itself, finalizers included
Finalized(l) == lease[l] \in {"revoked", "escaped"} /\ Freed(l)         \* `leasing`: `Fiber.interrupt` has waited for the finalizers

Revoked(S) == lease' = [l \in Leases |-> IF l \in S /\ lease[l] = "held" THEN (IF Mutant = "early-release" THEN "escaped" ELSE "revoked") ELSE lease[l]]   \* revoke

-----------------------------------------------------------------------------
(* Operations.ts, Legality.ts *)

Ask(c) ==
  /\ call[c] = "idle" /\ host = "open"
  /\ \E a \in Asks : ask' = [ask EXCEPT ![c] = a]
  /\ call' = [call EXCEPT ![c] = "asked"]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, bond, runs, lease, inRun, host>> /\ Carries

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
                    /\ UNCHANGED <<want, awaited, stage, bond>>
     IN
     IF host = "closing" \/ met = "refused" \/ (op # "remove" /\ IsBoundToGo(p)) THEN
       Ends(c) /\ UNCHANGED <<phase, want, drive, awaited, stage, bond>>
     ELSE IF phase[p] = "parked" THEN resumed
     \* It shares the outcome of the other, so it ends when that does.
     ELSE IF met = "joins" THEN Ends(c) /\ UNCHANGED <<phase, want, drive, awaited, stage, bond>>
     ELSE IF met = "overtakes" THEN                                     \* takeOver
       /\ drive' = [x \in Plugins |-> IF drive[x] = first /\ phase[x] # "parked" THEN c ELSE drive[x]]
       /\ awaited' = [x \in Plugins |-> IF awaited[x] = first THEN c ELSE awaited[x]]
       \* The stop begins again, as a fiber of its own.
       /\ stage' = [x \in Plugins |-> IF drive[x] = first /\ phase[x] = "ending" THEN 0 ELSE stage[x]]
       /\ call' = [call EXCEPT ![c] = "waiting", ![first] = "done"]
       /\ UNCHANGED <<phase, want, bond>>
     ELSE CASE phase[p] = "rest" ->
            /\ want' = [want EXCEPT ![p] = IF @ = "gone" THEN @ ELSE WantAfter(op)]
            /\ bond' = [bond EXCEPT ![p] = IF op = "remove" THEN "none" ELSE @]
            /\ Ends(c) /\ UNCHANGED <<phase, drive, awaited, stage>>
       [] phase[p] \in {"building", "clearing"} ->                      \* awaitBuild
            /\ awaited' = [awaited EXCEPT ![p] = c]
            /\ call' = [call EXCEPT ![c] = "waiting"]
            /\ UNCHANGED <<phase, want, drive, stage, bond>>
       [] phase[p] = "active" ->                                        \* beginStop
            /\ phase' = [x \in Plugins |-> IF x \in StopsWith(p) THEN "draining" ELSE phase[x]]
            /\ drive' = [x \in Plugins |-> IF x \in StopsWith(p) THEN c ELSE drive[x]]
            /\ call' = [call EXCEPT ![c] = "waiting"]
            /\ UNCHANGED <<want, awaited, stage, bond>>
       \* "waits": a stop that is not an operation's own ends first, or is parked.
       [] OTHER -> FALSE
  /\ UNCHANGED <<runs, lease, inRun, ask, host>> /\ Carries

-----------------------------------------------------------------------------
(* Stops.ts: first all that stops for a call drains, and nothing closes *)

(* endAll, under the lock: from here on nothing of it can be undone *)
AllEnd(c) == LET all == GoingWith(Target(c)) IN
  /\ phase' = [p \in Plugins |-> IF p \in all /\ CanReturn(p) THEN "ending" ELSE phase[p]]
  /\ drive' = [p \in Plugins |->
       IF p \in all /\ CanReturn(p) /\ ~(phase[p] = "draining" /\ Target(drive[p]) \in all) THEN c ELSE drive[p]]
  /\ Gone(IF Mutant = "no-drop" THEN {} ELSE AtRestUnder({p \in all : CanReturn(p)}))

EndAll(c) ==                                                            \* endDrained
  /\ call[c] = "waiting" \/ (call[c] = "expired" /\ ask[c].mode = "revoke")
  /\ IsDraining(c) /\ ~HeldUp(Target(c))
  /\ AllEnd(c)
  /\ UNCHANGED <<awaited, stage, runs, lease, inRun, call, ask, host>> /\ Carries

Expire(c) ==                                                            \* drain: `flight.expiry`
  /\ call[c] = "waiting" /\ IsDraining(c)
  /\ call' = [call EXCEPT ![c] = "expired"]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, bond, runs, lease, inRun, ask, host>> /\ Carries

RevokeFor(c) ==                                                         \* drained(flight, true)
  /\ call[c] = "expired" /\ ask[c].mode = "revoke" /\ IsDraining(c)
  /\ LET all == GoingWith(Target(c)) IN \E p \in all :
       /\ CanReturn(p) /\ \E l \in Holding(p, all) : lease[l] = "held"
       /\ Revoked(Holding(p, all))
  /\ UNCHANGED <<phase, want, drive, awaited, stage, bond, runs, inRun, call, ask, host>> /\ Carries

(* returnsWith, once `ph` is what the phases are: what comes back with `p` *)
RECURSIVE Back(_, _)
Back(S, ph) ==
  LET stays(d) == drive[d] \in Calls /\ Target(drive[d]) = d /\ ask[drive[d]].mode # "abort"
      more == {d \in Plugins \ S : ph[d] = "parked" /\ bond[d] # "leaving" /\ Needs(d) \cap S # {} /\ ~stays(d) /\ \A q \in Needs(d) : ph[q] = "active" \/ q \in S \/ (q = Mounts[d] /\ ph[q] = "building" /\ Mutant # "no-building-parent")}
  IN IF more = {} THEN S ELSE Back(S \cup more, ph)

GiveUp(c) ==                                                            \* giveUp, afterDrain, park, verdictOnReturn, undo
  \* With "revoke" once those whose leases were taken back have had their time to end: that may pass at any moment too.
  /\ call[c] = "expired" /\ (Mutant = "patient-revoke" => ask[c].mode # "revoke")
  /\ LET p == Target(c)
         blind == Mutant = "blind-give-up"
         parked == [x \in Plugins |-> IF drive[x] = c /\ (phase[x] = "draining" \/ (blind /\ Stopping(x))) THEN "parked" ELSE phase[x]]
         back == IF ask[c].mode = "abort" /\ ~IsDeparting(p) /\ Lost(p) = {} THEN Back({p}, parked) ELSE {}
     IN
     IF ~blind /\ ~IsDraining(c) THEN
       call' = [call EXCEPT ![c] = "waiting"] /\ UNCHANGED <<phase, drive, want, bond>>
     ELSE IF ~blind /\ ~HeldUp(p) THEN
       call' = [call EXCEPT ![c] = "waiting"] /\ AllEnd(c)
     ELSE
       /\ phase' = [x \in Plugins |-> IF x \in back THEN "active" ELSE parked[x]]
       /\ drive' = [x \in Plugins |-> IF x \in back THEN None ELSE drive[x]]
       /\ Ends(c) /\ UNCHANGED <<want, bond>>
  /\ UNCHANGED <<awaited, stage, runs, lease, inRun, ask, host>> /\ Carries

Abort(p) ==                                                             \* Operations.ts: abort, verdictOnAbort
  /\ phase[p] = "parked" /\ Pending(p) # None /\ ~IsDeparting(p) /\ Lost(p) = {} /\ host = "open"
  /\ LET back == Back({p}, phase) IN
     /\ phase' = [x \in Plugins |-> IF x \in back THEN "active" ELSE phase[x]]
     /\ drive' = [x \in Plugins |-> IF x \in back THEN None ELSE drive[x]]
  /\ UNCHANGED <<want, awaited, stage, bond, runs, lease, inRun, call, ask, host>> /\ Carries

-----------------------------------------------------------------------------
(* Stops.ts: then each closes after what depends on it *)

IsEnding(p) == phase[p] = "ending" /\ ~Settled(drive[p])
(* The drives under which `d` is waited for (`alongside`; `seeOff`, for its removal) *)
WaitedFor(d) ==
  {drive[p] : p \in {q \in Needs(d) : (IsEnding(q) /\ stage[q] = 0) \/ stage[q] = 5}}
  \cup (IF host = "open" /\ ((bond[d] = "leaving" /\ (Mutant = "unattended" => ~unattended[d])) \/ \E p \in Needs(d) : stage[p] = 4) THEN {"own"} ELSE {})

TakeAlong(d) ==                                                         \* awaitDependent, leftToTake, takeAlong
  /\ Mutant # "no-take-along"
  /\ phase[d] = "parked" \/ (phase[d] = "draining" /\ Target(drive[d]) # d)
  /\ \E by \in WaitedFor(d) : drive' = [drive EXCEPT ![d] = by]
  /\ phase' = [phase EXCEPT ![d] = "ending"]
  /\ Gone(AtRestUnder({d}))
  /\ UNCHANGED <<awaited, stage, runs, lease, inRun, call, ask, host>> /\ Carries

RevokeDependent(d) ==                                                   \* awaitDependent, within: the limit of the provider's stop
  /\ phase[d] = "draining" /\ WaitedFor(d) # {}
  /\ \E l \in LeasesOn(d) : lease[l] = "held"
  /\ Revoked(LeasesOn(d))
  /\ UNCHANGED <<phase, want, drive, awaited, stage, bond, runs, inRun, call, ask, host>> /\ Carries

DependentsGone(p) ==                                                    \* stopOnce: alongside
  /\ IsEnding(p) /\ stage[p] = 0
  /\ Mutant = "no-dependents" \/ Dependents(p) = {}
  /\ stage' = [stage EXCEPT ![p] = 1]
  /\ UNCHANGED <<phase, want, drive, awaited, bond, runs, lease, inRun, call, ask, host>> /\ Carries

RevokeEnding(p) ==                                                      \* stopOnce: within
  /\ IsEnding(p)
  /\ \E l \in LeasesOn(p) : lease[l] = "held"
  /\ Revoked(LeasesOn(p))
  /\ UNCHANGED <<phase, want, drive, awaited, stage, bond, runs, inRun, call, ask, host>> /\ Carries

LeasesGone(p) ==                                                        \* stopOnce: noLeases
  /\ IsEnding(p) /\ stage[p] = 1
  /\ Mutant = "no-leases" \/ LeasesOn(p) = {}
  /\ stage' = [stage EXCEPT ![p] = 2]
  /\ UNCHANGED <<phase, want, drive, awaited, bond, runs, lease, inRun, call, ask, host>> /\ Carries

BeginClose(p) ==                                                        \* stopOnce, under the lock: it asks neither question again
  /\ IsEnding(p) /\ stage[p] = 2
  /\ phase' = [phase EXCEPT ![p] = "closing"]
  /\ stage' = [stage EXCEPT ![p] = 0]
  /\ UNCHANGED <<want, drive, awaited, bond, runs, lease, inRun, call, ask, host>> /\ Carries

ScopeCloses(p) == phase[p] \in {"closing", "clearing"} /\ stage[p] = 0

Ended(p, left) ==                                                       \* ended, verdictOnEnd, fulfil. `left`: what it is to do if nobody says more
  LET c == Pending(p)
      after == IF Fate(p) = "host-closes" \/ (IsGoing(p) /\ Mutant # "no-fate") THEN "gone" ELSE left IN
  /\ phase' = [phase EXCEPT ![p] = "rest"]
  /\ drive' = [drive EXCEPT ![p] = None]
  /\ awaited' = [awaited EXCEPT ![p] = None]
  /\ want' = [want EXCEPT ![p] = after]
  /\ bond' = [bond EXCEPT ![p] = IF after = "gone" THEN "none" ELSE @]
  /\ call' = IF c = None THEN call ELSE [call EXCEPT ![c] = "done"]
  \* Work that the plugin has let loose may outlive it, with its lease.
  /\ inRun' = [l \in Leases |-> inRun[l] /\ By[l] # p]

Closed(p) ==                                                            \* close
  /\ ScopeCloses(p)
  /\ Ended(p, IF Pending(p) = None THEN want[p] ELSE WantAfter(ask[Pending(p)].op))
  /\ UNCHANGED <<stage, runs, lease, ask, host>> /\ Carries

HostCloses ==                                                           \* Close.ts: stopAll; Stops.ts: closeDown, verdictOnClose
  /\ host = "open"
  /\ host' = "closing"
  /\ phase' = [p \in Plugins |-> IF phase[p] \in {"active", "draining", "parked", "ending"} THEN "ending" ELSE phase[p]]
  /\ drive' = [p \in Plugins |-> IF phase[p] = "active" \/ Stopping(p) THEN "host" ELSE drive[p]]
  /\ Gone({p \in Plugins : phase[p] = "rest"})
  /\ stage' = [p \in Plugins |-> IF phase[p] = "ending" THEN 0 ELSE stage[p]]
  /\ call' = [c \in Calls |-> IF \E p \in Plugins : Pending(p) = c \/ (Stopping(p) /\ drive[p] = c) THEN "done" ELSE call[c]]
  /\ UNCHANGED <<awaited, bond, runs, lease, inRun, ask>> /\ Carries

-----------------------------------------------------------------------------
(* A step of the host dies (internal/rescued.ts): its clock, its log or whoever listens to it is broken (BEH-BR-107, 116) *)

Dies == deaths < MaxDeaths /\ deaths' = deaths + 1

StopDies(p) ==                                                          \* stop: `once`, `once` again, `atOnce`
  /\ Dies /\ IsEnding(p)
  /\ phase' = IF died[p] THEN [phase EXCEPT ![p] = "closing"] ELSE phase
  /\ stage' = [stage EXCEPT ![p] = IF died[p] THEN 5 ELSE 0]
  /\ died' = [died EXCEPT ![p] = ~@]
  /\ UNCHANGED <<want, drive, awaited, bond, runs, lease, inRun, call, ask, host, drainDied, unattended>>

AtOnceRevokes(p) ==                                                     \* atOnce: revoke
  /\ stage[p] = 5 /\ \E l \in LeasesOn(p) : lease[l] = "held"
  /\ Revoked(LeasesOn(p))
  /\ UNCHANGED <<phase, want, drive, awaited, stage, bond, runs, inRun, call, ask, host>> /\ Carries

AtOnceCloses(p) ==                                                      \* atOnce: what uses it closes first, however often a step has died
  /\ stage[p] = 5 /\ LeasesOn(p) = {} /\ (Mutant = "alone-at-once" \/ Dependents(p) = {})
  /\ stage' = [stage EXCEPT ![p] = 0]
  /\ UNCHANGED <<phase, want, drive, awaited, bond, runs, lease, inRun, call, ask, host>> /\ Carries

DrainDies(c) ==                                                         \* drain: `once`, `once` again, endAll
  /\ Dies /\ call[c] \in {"waiting", "expired"} /\ IsDraining(c)
  /\ call' = [call EXCEPT ![c] = "waiting"]
  /\ IF drainDied[c] THEN AllEnd(c) ELSE UNCHANGED <<phase, drive, want, bond>>
  /\ drainDied' = [drainDied EXCEPT ![c] = ~@]
  /\ UNCHANGED <<awaited, stage, runs, lease, inRun, ask, host, died, unattended>>

ClearDies(p) ==                                                         \* clear: it begins again
  /\ Dies /\ stage[p] \in {3, 4}
  /\ stage' = [stage EXCEPT ![p] = 3]
  /\ UNCHANGED <<phase, want, drive, awaited, bond, runs, lease, inRun, call, ask, host, died, drainDied, unattended>>

EndDies(p) ==                                                           \* giveUpOn: while its scope closes
  /\ Dies /\ (ScopeCloses(p) \/ (Mutant = "orphans" /\ stage[p] \in {3, 4}))
  /\ Ended(p, "failed")
  /\ stage' = [stage EXCEPT ![p] = 0]
  /\ UNCHANGED <<runs, lease, ask, host, died, drainDied, unattended>>

SeeOffDies(p) ==                                                        \* seeOff: awaitDependent
  /\ Dies /\ bond[p] = "leaving" /\ ~unattended[p] /\ CanReturn(p)
  /\ unattended' = [unattended EXCEPT ![p] = TRUE]
  /\ UNCHANGED <<phase, want, drive, awaited, stage, bond, runs, lease, inRun, call, ask, host, died, drainDied>>

-----------------------------------------------------------------------------

HostStep ==
  \/ \E p \in Plugins : Start(p) \/ Built(p) \/ BuildFails(p) \/ TakeAlong(p) \/ RevokeDependent(p) \/ DependentsGone(p)
                        \/ RevokeEnding(p) \/ LeasesGone(p) \/ BeginClose(p) \/ Closed(p)
                        \/ ClearBegins(p) \/ ClearEnds(p) \/ Dismiss(p) \/ AtOnceRevokes(p) \/ AtOnceCloses(p)
  \/ \E c \in Calls : Decide(c) \/ EndAll(c) \/ Expire(c) \/ RevokeFor(c) \/ GiveUp(c)
  \/ \E l \in Leases : Finalized(l)
Others ==
  \/ \E p \in Plugins : Breaks(p) \/ Abort(p) \/ Mount(p) \/ Unmount(p)
  \/ \E l \in Leases : Take(l) \/ Release(l)
  \/ \E c \in Calls : Ask(c)
  \/ HostCloses
Deaths ==
  \/ \E p \in Plugins : StopDies(p) \/ ClearDies(p) \/ EndDies(p) \/ SeeOffDies(p)
  \/ \E c \in Calls : DrainDies(c)
Next == HostStep \/ Others \/ Deaths

Spec == Init /\ [][Next]_vars

(* A limit passes, a build and a close end, and so do the finalizers of a lease that is not `Endless`. Nobody has to release a lease. *)
Fairness ==
  /\ \A p \in Plugins :
       /\ WF_vars(Built(p) \/ BuildFails(p)) /\ WF_vars(TakeAlong(p)) /\ WF_vars(RevokeDependent(p)) /\ WF_vars(DependentsGone(p))
       /\ WF_vars(RevokeEnding(p)) /\ WF_vars(LeasesGone(p)) /\ WF_vars(BeginClose(p)) /\ WF_vars(Closed(p))
       /\ WF_vars(ClearBegins(p)) /\ WF_vars(ClearEnds(p)) /\ WF_vars(Dismiss(p))
       /\ WF_vars(AtOnceRevokes(p)) /\ WF_vars(AtOnceCloses(p))
  /\ \A c \in Calls : WF_vars(Decide(c)) /\ WF_vars(EndAll(c)) /\ WF_vars(Expire(c)) /\ WF_vars(RevokeFor(c)) /\ WF_vars(GiveUp(c))
  /\ \A l \in Leases \ Endless : WF_vars(Finalized(l))
FairSpec == Spec /\ Fairness

-----------------------------------------------------------------------------
(* Safety *)

(* INV-BR-006 *)
NoCloseUnderLease == \A p \in Plugins, l \in Leases : ScopeCloses(p) /\ p \in On[l] => ~InUse(l)
(* INV-BR-005 *)
DependentsCloseFirst == \A p \in Plugins : ScopeCloses(p) => Dependents(p) = {}
(* What is active has all that it uses, also after a stop was undone (BEH-BR-074). A child learns in a change of its own that the build of its parent has failed *)
ActiveHasProviders == \A p \in Plugins : phase[p] = "active" => Lost(p) = {} \/ (Mounts[p] # None /\ Lost(p) = {Mounts[p]} /\ stage[Mounts[p]] = 3)
(* BEH-BR-125: nothing of a parent closes before its children are gone, so that the next run can mount them again *)
ChildrenGoFirst == \A p \in Plugins : ScopeCloses(p) \/ ~HasRun(p) => Children(p) = {}
(* BEH-BR-080: a stop that stays parked waits for a call about this plugin, or for something it needs. Nobody would take up another *)
ParkedHasCause == \A p \in Plugins : phase[p] = "parked" => Pending(p) # None \/ Lost(p) # {} \/ bond[p] = "leaving"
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
(* The same with leases that never end: a call ends all the same, unless a stop that was never its own, and that nobody can undo, waits for one *)
CallsEndUnlessStuck == \A c \in Calls : call[c] = "asked" ~>
  call[c] = "done" \/ \E p \in Plugins : phase[p] = "ending" /\ drive[p] \notin Calls /\ LeasesOn(p) \cap Endless # {}
EndingEnds == \A p \in Plugins : phase[p] = "ending" ~> phase[p] = "rest"
(* BEH-BR-121: whoever removes a child sees it gone, unless the parent is left parked, which only another call ends *)
RemovalsEnd == \A p \in Plugins :
  /\ bond[p] = "leaving" ~> bond[p] = "none"
  /\ bond[p] = "asked" ~> bond[p] = "none" \/ phase[Mounts[p]] = "parked"
HostRests == host = "closing" ~> \A p \in Plugins : phase[p] = "rest"
=============================================================================
