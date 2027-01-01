---------------------------- MODULE DispatchWait ----------------------------
(***************************************************************************)
(* One `check` of an event that plugins have rules for, while these        *)
(* restart, fail, fall asleep, are removed or turned off, and while the    *)
(* host closes (packages/core/src: Audience.ts; `restOfFree` in            *)
(* Settling.ts; `begin` and `check` in EventBus.ts). It wakes who sleeps,  *)
(* waits for who is on its way, takes the list of those that hear it, sees *)
(* whose rule is missing, and asks the others one after another. Between   *)
(* any two of these steps others go on. The caller may hold some of them.  *)
(* Mutant leaves out one guard; "none" is what the code does, "one-look"   *)
(* and "forgets-at-close" what it did before CCR-BR-194 and CCR-BR-199.    *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Audience.ts: isAsleep, isComingUp, listenersToCome, missingFrom, whyMissing, makeAudience
   Observation.ts: isToStay, wantedIn, isComingBack
   Settling.ts: rest, stuckOf, restOfFree
   EventBus.ts: admits, begin, check *)
EXTENDS Naturals, FiniteSets
CONSTANTS
  Plugins,   \* each says in its definition that it has a rule
  Lazy,      \* those of them that can sleep
  Changes,   \* how often others restart, break, remove or turn off one. To fall asleep does not count
  Mutant

VARIABLES
  host,      \* "open" | "closing"
  plugin,    \* "asleep" | "starting" | "active" | "restarts" | "idles" (stops, to sleep) | "goes" (is removed) | "failed" | "off" | "ends" (stops with the host) | "gone"
  woken,     \* those that were woken while they stopped to sleep
  held,      \* those that the caller holds: they cannot stop before the call has ended, unless the host closes
  unwanted,  \* those that somebody has removed or turned off
  kept,      \* what the host remembers as it begins to close: those that were wanted
  left,      \* the changes that are left
  call,      \* "looks" | "wakes" | "waits" | "takes" | "judges" | "asks" | the outcome: "passes" | "refused" | "missing" | "dies"
  first,     \* those that were on their way at the call
  round,     \* those that it still wakes in this round
  wakes,     \* plugin -> how often it has woken it
  heard,     \* the list that it took
  answered,  \* those of them that have let it pass
  missed,    \* those without whose rule it ended
  since      \* those that have changed since its wait ended
vars == <<host, plugin, woken, held, unwanted, kept, left, call, first, round, wakes, heard, answered, missed, since>>
mine == <<call, first, round, wakes, heard, answered, missed>>

Over == {"passes", "refused", "missing", "dies"}
Most == 2                                                         \* how often one is woken
In(S) == {p \in Plugins : plugin[p] \in S}
ToCome == In({"asleep", "starting", "restarts", "idles"})         \* `listenersToCome`
Moving == In({"starting", "restarts", "idles", "goes", "ends"})   \* `isUnsettled`
HeldUp == held \cap Moving                                        \* `holdsUp("rest")`
Sleeping == In({"asleep", "idles"})
ToWake == IF Mutant = "wakes-nobody" THEN {} ELSE {p \in Sleeping : wakes[p] < Most \/ Mutant = "wakes-for-ever"}

Init ==
  /\ host = "open" /\ plugin \in [Plugins -> {"asleep", "starting", "active", "restarts", "goes", "failed", "off"}] /\ In({"asleep"}) \subseteq Lazy
  /\ held \in SUBSET In({"active", "restarts", "goes"})
  /\ woken = {} /\ unwanted = In({"goes", "off"}) /\ kept = {} /\ left = Changes
  /\ call = "looks" /\ first = ToCome /\ round = {} /\ wakes = [p \in Plugins |-> 0]
  /\ heard = {} /\ answered = {} /\ missed = {} /\ since = {}

(* ---- the plugins ---- *)
Becomes(p, s) == plugin' = [plugin EXCEPT ![p] = s] /\ since' = since \cup {p}
Free(p) == p \notin held \/ call \in Over
Built(p) ==
  /\ plugin[p] = "starting"
  /\ \/ host = "open" /\ (Becomes(p, "active") \/ Becomes(p, "failed"))
     \/ host = "closing" /\ Becomes(p, "ends")
  /\ UNCHANGED <<host, woken, held, unwanted, kept, left, mine>>
Stopped(p) ==
  /\ \/ plugin[p] = "restarts" /\ Free(p) /\ Becomes(p, "starting")
     \/ plugin[p] = "idles" /\ Becomes(p, IF p \in woken THEN "starting" ELSE "asleep")
     \/ plugin[p] = "goes" /\ Free(p) /\ Becomes(p, "gone")
     \/ plugin[p] = "ends" /\ Becomes(p, "gone")                  \* the limit of the close takes it from whoever holds it
  /\ woken' = woken \ {p} /\ UNCHANGED <<host, held, unwanted, kept, left, mine>>
FallsAsleep(p) == host = "open" /\ call \notin Over /\ p \in Lazy \ held /\ plugin[p] = "active" /\ Becomes(p, "idles") /\ UNCHANGED <<host, woken, held, unwanted, kept, left, mine>>
Changed(p) ==
  /\ host = "open" /\ left > 0 /\ left' = left - 1 /\ call \notin Over
  /\ \/ plugin[p] = "active" /\ (Becomes(p, "restarts") \/ Becomes(p, "failed")) /\ UNCHANGED unwanted
     \/ plugin[p] \in {"active", "restarts"} /\ Becomes(p, "goes") /\ unwanted' = unwanted \cup {p}
     \/ plugin[p] \in {"asleep", "failed", "off"} /\ Becomes(p, "gone") /\ unwanted' = unwanted \cup {p}
     \/ plugin[p] \in {"asleep", "failed"} /\ Becomes(p, "off") /\ unwanted' = unwanted \cup {p}
  /\ UNCHANGED <<host, woken, held, kept, mine>>
(* All stop in the step in which the close begins, but for those that build. *)
Close ==
  /\ host = "open" /\ call \notin Over /\ host' = "closing" /\ kept' = In({"asleep", "starting", "active", "restarts", "idles", "failed"}) \ unwanted
  /\ plugin' = [p \in Plugins |-> CASE plugin[p] = "starting" -> "starting" [] plugin[p] \in {"active", "restarts", "idles", "goes"} -> "ends" [] OTHER -> "gone"]
  /\ since' = Plugins /\ UNCHANGED <<woken, held, unwanted, left, mine>>

(* ---- the wait: `broughtUp` ---- *)
Look ==
  /\ call = "looks" /\ round' = ToWake
  /\ call' = IF ToCome = {} THEN "takes" ELSE "wakes"
  /\ since' = {} /\ UNCHANGED <<host, plugin, woken, held, unwanted, kept, left, first, wakes, heard, answered, missed>>
(* A trigger does nothing to one that has come up, gone or been turned off by now. A closing host wakes nobody. *)
Wake ==
  /\ call = "wakes"
  /\ IF round = {} THEN call' = "waits" /\ UNCHANGED <<plugin, woken, round, wakes, since>>
     ELSE IF host = "closing" THEN call' = "takes" /\ round' = {} /\ UNCHANGED <<plugin, woken, wakes, since>>
     ELSE \E p \in round :
       /\ round' = round \ {p} /\ wakes' = [wakes EXCEPT ![p] = IF @ < Most THEN @ + 1 ELSE @]
       /\ woken' = (IF plugin[p] = "idles" THEN woken \cup {p} ELSE woken)
       /\ plugin' = (IF plugin[p] = "asleep" THEN [plugin EXCEPT ![p] = "starting"] ELSE plugin)
       /\ UNCHANGED <<call, since>>
  /\ UNCHANGED <<host, held, unwanted, kept, left, first, heard, answered, missed>>
Awaited == (IF Mutant = "one-look" THEN first ELSE Plugins) \cap ToCome \cap Moving
Rested == Awaited \subseteq (IF Mutant = "waits-for-own" THEN {} ELSE HeldUp)
Rest ==
  /\ call = "waits" /\ (host = "closing" \/ Rested)
  /\ call' = (IF host = "open" /\ ToWake # {} /\ Mutant # "one-look" THEN "looks" ELSE "takes")
  /\ since' = {} /\ UNCHANGED <<host, plugin, woken, held, unwanted, kept, left, first, round, wakes, heard, answered, missed>>

(* ---- the dispatch ---- *)
Take ==
  /\ call = "takes" /\ call' = "judges" /\ heard' = In({"active"})
  /\ UNCHANGED <<host, plugin, woken, held, unwanted, kept, left, first, round, wakes, answered, missed, since>>
(* `wantedIn`. *)
Wanted ==
  CASE Mutant = "forgets-at-close" /\ host = "closing" -> {}
    [] Mutant = "misses-all" -> Plugins \ In({"gone"})
    [] host = "open" -> Plugins \ (In({"gone"}) \cup unwanted)
    [] OTHER -> kept
Judge ==
  /\ call = "judges" /\ missed' = Wanted \ heard
  /\ call' = (IF missed' = {} THEN "asks" ELSE "missing")
  /\ UNCHANGED <<host, plugin, woken, held, unwanted, kept, left, first, round, wakes, heard, answered, since>>
(* One that has stopped meanwhile does not answer, and the dispatch says so. *)
AskNext ==
  /\ call = "asks"
  /\ IF heard = answered THEN call' = "passes" /\ UNCHANGED answered
     ELSE \E p \in heard \ answered :
       IF plugin[p] = "active" THEN (answered' = answered \cup {p} /\ UNCHANGED call) \/ (call' = "refused" /\ UNCHANGED answered)
       ELSE IF Mutant = "skips-the-stopped" THEN answered' = answered \cup {p} /\ UNCHANGED call
       ELSE call' = "dies" /\ UNCHANGED answered
  /\ UNCHANGED <<host, plugin, woken, held, unwanted, kept, left, first, round, wakes, heard, missed, since>>

Step == Look \/ Wake \/ Rest \/ Take \/ Judge \/ AskNext
Next == Close \/ Step \/ \E p \in Plugins : Built(p) \/ Stopped(p) \/ FallsAsleep(p) \/ Changed(p)
(* A build and a stop end; nobody has to restart, remove or wake anything, and the host need not close. *)
Spec == Init /\ [][Next]_vars /\ WF_vars(Step) /\ \A p \in Plugins : WF_vars(Built(p)) /\ WF_vars(Stopped(p))

(* Whoever has a rule and was neither removed nor turned off is asked, also once the host closes: what the plugins were at first is known here, whatever the host remembers (BEH-BR-142). *)
NothingUnasked == [][call = "judges" /\ call' = "asks" => Plugins \ unwanted \subseteq heard]_vars
(* All that were asked were there for it, and let it pass. *)
AllAnswered == [][\A p \in answered' \ answered : plugin[p] = "active"]_vars
PassesWhole == call = "passes" => answered = heard
(* Nobody is missed whom somebody has turned off or removed. *)
OffIsNotMissed == [][call = "judges" => missed' \cap unwanted = {}]_vars
(* Of an open host none is missed that the wait could have brought: only one that is down for good, that waits for the caller, that fell asleep again and again, or that has changed since. *)
MissedForCause == [][call = "judges" /\ host = "open" => \A p \in missed' : plugin[p] \in {"failed", "off", "gone"} \/ p \in HeldUp \cup since \/ wakes[p] = Most]_vars
Ends == <>(call \in Over)
=============================================================================
