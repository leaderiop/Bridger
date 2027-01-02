----------------------------- MODULE ListTurns -----------------------------
(***************************************************************************)
(* Lists of one realm that take turns while their callers hold plugins,    *)
(* and wait for what they have changed to come to rest                     *)
(* (packages/core/src/Reconcile.ts: inTurn, awaiting, heldAgainst,         *)
(* applyWhole; Settling.ts: rest with "pass over", stuckOn). A plugin that *)
(* a caller holds closes only once that caller lets go, which it does only *)
(* after its call has ended. Other callers restart one plugin. A list that  *)
(* is applied as a whole stops what it cannot bring back only once all     *)
(* before that has come to rest.                                           *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Reconcile.ts: inTurn, awaiting, heldAgainst, applyWhole
   Settling.ts: rest, stuckOf, restOfFree, inTheWayOf, stuckOn *)
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS Callers, Plugins, Mutant, None,
  ForGood,  \* the plugins that hold something which no later start brings back
  Limited   \* whether a drain has a limit; it has none with "forever"

VARIABLES
  holds,    \* caller -> the plugins it holds until its call has ended
  stops,    \* caller -> the plugins that its list stops, one after another
  whole,    \* caller -> whether the list is applied as a whole ("undo")
  watched,  \* caller -> the plugins that its list waits for in the end: those that it names, and those that need what it changes
  restarts, \* caller -> the plugin that it restarts, or None when it has a list
  queue,    \* the calls with a list in the order in which they came; the first has its turn
  call,     \* caller -> "idle" | "queued" | "runs" | "proves" | "rests" | "undoes" | "restarts" | the outcome: "applied" | "refused" | "rolled back"
  awaited,  \* the plugin that the list whose turn it is stops now, or None
  done,     \* caller -> the plugins that its list has stopped
  rejected, \* caller -> those that it could not
  proved,   \* the callers whose list has seen that what it did before the first of ForGood stands
  up,       \* the plugins that run
  going,    \* those of them that drain, to start again
  touched   \* whether somebody who holds nothing has restarted one
vars == <<holds, stops, whole, watched, restarts, queue, call, awaited, done, rejected, proved, up, going, touched>>

Over == {"applied", "refused", "rolled back"}
Open(c) == call[c] \notin Over
(* Whose lease keeps the plugin from closing: that of a caller whose call has ended is given back. *)
HeldBy(p) == {c \in Callers : Open(c) /\ p \in holds[c]}
Turn(c) == queue # <<>> /\ Head(queue) = c
Left(c) == stops[c] \ (done[c] \cup rejected[c])
(* Of those that it waits for in the end, the ones that still change by themselves. *)
Moving(c) == (IF call[c] = "proves" THEN watched[c] \ Left(c) ELSE watched[c]) \cap going
(* The wait ends once each of these waits for the caller itself. *)
AtRest(c) == Moving(c) \subseteq (IF Mutant = "waits-for-own" THEN {} ELSE holds[c])
Rested(c) == AtRest(c) \/ (Mutant = "first-stuck" /\ Moving(c) \cap holds[c] # {})

Init ==
  /\ holds \in [Callers -> SUBSET Plugins]
  /\ stops = [c \in Callers |-> {}] /\ watched = stops /\ whole = [c \in Callers |-> FALSE] /\ restarts = [c \in Callers |-> None]
  /\ queue = <<>> /\ call = [c \in Callers |-> "idle"] /\ awaited = None
  /\ done = stops /\ rejected = stops /\ proved = {} /\ up = Plugins /\ going = {} /\ touched = FALSE

(* What a call has asked for and held is nothing once it is over: states that differ in that alone are one. *)
Of(f, rest) == [c \in Callers |-> IF call'[c] \in Over THEN rest ELSE f[c]]
KeptBut == holds' = Of(holds, {}) /\ stops' = Of(stops, {}) /\ watched' = Of(watched, {}) /\ whole' = Of(whole, FALSE) /\ restarts' = Of(restarts, None)
Kept == KeptBut /\ proved' = {c \in proved : call'[c] \notin Over}

(* A list of any kind. *)
Ask(c) == /\ call[c] = "idle" /\ call' = [call EXCEPT ![c] = "queued"] /\ queue' = Append(queue, c)
          /\ \E S, W \in SUBSET Plugins, b \in BOOLEAN : stops' = [stops EXCEPT ![c] = S] /\ watched' = [watched EXCEPT ![c] = W] /\ whole' = [whole EXCEPT ![c] = b]
          /\ UNCHANGED <<holds, restarts, awaited, done, rejected, proved, up, going, touched>>

Without(c) == SelectSeq(queue, LAMBDA x : x # c)
(* The list that has its turn waits for a plugin that this caller holds. One that is not applied as a whole has given up its turn before it waits in the end. *)
Stuck(c) == \/ awaited # None /\ c \in HeldBy(awaited)
            \/ queue # <<>> /\ call[Head(queue)] \in {"proves", "rests", "undoes"} /\ Moving(Head(queue)) \cap holds[c] # {}
(* A plugin whose cleanup runs again is at rest, and yet whoever stops it waits for that; the caller is then its finalizer. "blind-to-stop" looks only for those that move. *)
GiveUpTurn(c) ==
  /\ Mutant # "blind-queue" /\ (Mutant = "blind-to-stop" => awaited = None)
  /\ call[c] = "queued" /\ ~Turn(c) /\ Stuck(c) /\ (Mutant = "blind-proof" => call[Head(queue)] # "proves")
  /\ call' = [call EXCEPT ![c] = "refused"] /\ queue' = Without(c)
  /\ UNCHANGED <<awaited, done, rejected, up, going, touched>> /\ Kept

(* A list that is applied as a whole looks first at whether the caller is in its own way. *)
Begin(c) ==
  /\ call[c] = "queued" /\ Turn(c)
  /\ IF whole[c] /\ stops[c] \cap up \cap holds[c] # {} /\ Mutant # "no-look-ahead"
       THEN call' = [call EXCEPT ![c] = "refused"] /\ queue' = Tail(queue)
       ELSE call' = [call EXCEPT ![c] = "runs"] /\ UNCHANGED queue
  /\ UNCHANGED <<awaited, done, rejected, up, going, touched>> /\ Kept

(* Each change is an ordinary operation: it refuses what would wait for its own caller. *)
Reject(c) ==
  /\ call[c] = "runs" /\ awaited = None /\ Mutant # "no-refusal"
  /\ \E p \in Left(c) \cap holds[c] :
       /\ rejected' = [rejected EXCEPT ![c] = @ \cup {p}]
       /\ call' = [call EXCEPT ![c] = IF whole[c] THEN "undoes" ELSE @]
  /\ UNCHANGED <<queue, awaited, done, up, going, touched>> /\ Kept
MayStop(c, p) == whole[c] /\ p \in ForGood => c \in proved
(* All else is done. *)
Prove(c) ==
  /\ call[c] = "runs" /\ awaited = None /\ whole[c] /\ c \notin proved
  /\ Left(c) # {} /\ Left(c) \subseteq ForGood /\ call' = [call EXCEPT ![c] = "proves"]
  /\ UNCHANGED <<queue, awaited, done, rejected, up, going, touched>> /\ Kept
(* One that comes up only after the caller is a reason to take the list back here too. *)
Proven(c) ==
  /\ call[c] = "proves" /\ Rested(c)
  /\ IF Moving(c) # {} THEN call' = [call EXCEPT ![c] = "undoes"] /\ UNCHANGED proved ELSE call' = [call EXCEPT ![c] = "runs"] /\ proved' = proved \cup {c}
  /\ UNCHANGED <<queue, awaited, done, rejected, up, going, touched>> /\ KeptBut
Stop(c) ==
  /\ call[c] = "runs" /\ awaited = None
  /\ \E p \in Left(c) : (p \notin holds[c] \/ Mutant = "no-refusal") /\ (MayStop(c, p) \/ Mutant = "no-proof") /\ awaited' = p
  /\ UNCHANGED <<queue, call, done, rejected, up, going, touched>> /\ Kept
(* Whoever restarts the plugin hears how that has ended in the same step. *)
Told(calls, p, outcome) == [c \in Callers |-> IF calls[c] = "restarts" /\ restarts[c] = p THEN outcome ELSE calls[c]]
Closed(c) ==
  /\ call[c] = "runs" /\ awaited # None /\ HeldBy(awaited) = {}
  /\ up' = up \ {awaited} /\ going' = going \ {awaited} /\ done' = [done EXCEPT ![c] = @ \cup {awaited}] /\ awaited' = None
  /\ call' = Told(call, awaited, "applied")
  /\ UNCHANGED <<queue, rejected, touched>> /\ Kept
(* The limit of the drain has passed: the plugin stays. *)
Expired(c) ==
  /\ Limited /\ call[c] = "runs" /\ awaited # None /\ HeldBy(awaited) # {}
  /\ rejected' = IF whole[c] THEN rejected ELSE [rejected EXCEPT ![c] = @ \cup {awaited}]
  /\ call' = IF whole[c] THEN [call EXCEPT ![c] = "undoes"] ELSE call
  /\ awaited' = None /\ UNCHANGED <<queue, done, up, going, touched>> /\ Kept

(* A change that is not possible for any other reason, or a plugin that does not start. *)
Fail(c) == /\ call[c] \in {"runs", "proves", "rests"} /\ whole[c] /\ awaited = None /\ call' = [call EXCEPT ![c] = "undoes"]
           /\ UNCHANGED <<queue, awaited, done, rejected, up, going, touched>> /\ Kept
(* All is changed. The next list may begin, unless this one may still have to be taken back. *)
Changed(c) ==
  /\ call[c] = "runs" /\ awaited = None /\ Left(c) = {}
  /\ call' = [call EXCEPT ![c] = "rests"] /\ queue' = IF whole[c] THEN queue ELSE Tail(queue)
  /\ UNCHANGED <<awaited, done, rejected, up, going, touched>> /\ Kept
Forgotten(c) == IF call'[c] \in Over THEN done' = [done EXCEPT ![c] = {}] /\ rejected' = [rejected EXCEPT ![c] = {}] ELSE UNCHANGED <<done, rejected>>
(* One that comes up only after the caller is a reason to take a whole list back. *)
End(c) ==
  /\ call[c] = "rests" /\ Rested(c)
  /\ IF whole[c] /\ Moving(c) # {}
       THEN call' = [call EXCEPT ![c] = "undoes"] /\ UNCHANGED queue
       ELSE call' = [call EXCEPT ![c] = "applied"] /\ queue' = IF whole[c] THEN Tail(queue) ELSE queue
  /\ Forgotten(c) /\ UNCHANGED <<awaited, up, going, touched>> /\ Kept
TakeBack(c) ==
  /\ call[c] = "undoes" /\ Rested(c)
  /\ up' = up \cup done[c] /\ call' = [call EXCEPT ![c] = "rolled back"] /\ queue' = Tail(queue)
  /\ Forgotten(c) /\ UNCHANGED <<awaited, going, touched>> /\ Kept

(* ---- restarts, which wait for no turn ---- *)
Restart(c) ==
  /\ call[c] = "idle"
  /\ \E p \in Plugins :
       IF p \in holds[c] \/ p \notin up
         THEN call' = [call EXCEPT ![c] = "refused"] /\ holds' = [holds EXCEPT ![c] = {}] /\ UNCHANGED <<restarts, going>>
         ELSE call' = [call EXCEPT ![c] = "restarts"] /\ restarts' = [restarts EXCEPT ![c] = p] /\ going' = going \cup {p} /\ UNCHANGED holds
  /\ UNCHANGED <<stops, watched, whole, queue, awaited, done, rejected, proved, up, touched>>
(* By somebody who holds nothing, so that nobody waits for them. Once is enough. *)
RestartElsewhere(p) ==
  /\ ~touched /\ p \in up \ going /\ going' = going \cup {p} /\ touched' = TRUE
  /\ UNCHANGED <<holds, stops, whole, watched, restarts, queue, call, awaited, done, rejected, proved, up>>
ComesBack(p) ==
  /\ p \in going /\ p # awaited /\ HeldBy(p) = {}
  /\ going' = going \ {p} /\ call' = Told(call, p, "applied")
  /\ UNCHANGED <<queue, awaited, done, rejected, up, touched>> /\ Kept
RestartExpired(p) ==
  /\ Limited /\ p \in going /\ p # awaited /\ HeldBy(p) # {}
  /\ going' = going \ {p} /\ call' = Told(call, p, "refused")
  /\ UNCHANGED <<queue, awaited, done, rejected, up, touched>> /\ Kept

Step(c) == \/ GiveUpTurn(c) \/ Begin(c) \/ Reject(c) \/ Prove(c) \/ Proven(c) \/ Stop(c) \/ Closed(c) \/ Expired(c) \/ Changed(c) \/ End(c) \/ TakeBack(c)
Next == \/ \E c \in Callers : Ask(c) \/ Restart(c) \/ Step(c) \/ Fail(c)
        \/ \E p \in Plugins : RestartElsewhere(p) \/ ComesBack(p) \/ RestartExpired(p)
(* Nobody holds a plugin for ever: here that is until a call has ended, so each is made. *)
Spec == /\ Init /\ [][Next]_vars
        /\ \A c \in Callers : WF_vars(Step(c)) /\ WF_vars(Ask(c) \/ Restart(c))
        /\ \A p \in Plugins : WF_vars(ComesBack(p) \/ RestartExpired(p))

(* For whom a call waits now. *)
WaitsFor(c) ==
  CASE call[c] = "queued" -> IF Stuck(c) THEN {} ELSE {Head(queue)} \* `stuckOn` sees the first
    [] call[c] = "runs" /\ awaited # None -> HeldBy(awaited)
    [] call[c] \in {"proves", "rests", "undoes"} -> UNION {HeldBy(p) : p \in Moving(c)}
    [] call[c] = "restarts" -> HeldBy(restarts[c])
    [] OTHER -> {}
(* Some callers wait for each other in a circle. One that waits for itself is no such circle: the code sees that. *)
Circle(S) == S # {} /\ \A c \in S : (WaitsFor(c) \ {c}) \cap S # {}
Crossed == \E S \in SUBSET Callers : Circle(S)

(* With a limit every call ends, whoever holds what (INV-BR-016, 017). *)
CallsEnd == \A c \in Callers : call[c] = "idle" ~> call[c] \in Over
(* Without one, a call waits for ever only when callers wait for each other: nothing looks for that (BEH-BR-088). *)
CallsEndUnlessCrossed == \A c \in Callers : call[c] = "idle" ~> (call[c] \in Over \/ Crossed)
(* Not so: `check.sh` has TLC show one with a list that waits in the end. *)
NoListInCircle == ~\E S \in SUBSET Callers : Circle(S) /\ \A c \in S : call[c] \in {"rests", "restarts"} /\ \E d \in S : call[d] = "rests"
(* A list tells of what it waits for once no other than those that wait for its caller still moves (BEH-BR-068, 157, 322). *)
ToldAtRest == [][\A c \in Callers : call[c] = "rests" /\ call'[c] = "applied" => Moving(c) \subseteq holds[c]]_vars
(* Nobody passes the list whose turn it is. *)
OneAtATime == \A c \in Callers : call[c] \in {"runs", "proves", "undoes"} \/ (call[c] = "rests" /\ whole[c]) => Turn(c)
(* A list that is refused as a whole has changed nothing: one that its caller was in the way of from the start is not even begun (INV-BR-048). *)
RefusedChangesNothing == \A c \in Callers : call[c] = "refused" => done[c] = {}
WholeSeesItself == \A c \in Callers : whole[c] => rejected[c] = {}
(* A whole list stops nothing for good before all that it did until then is at rest (BEH-BR-320, 322). *)
ForGoodLast == [][\A c \in Callers :
  /\ (Turn(c) /\ whole[c] /\ awaited = None /\ awaited' \in ForGood) => (Left(c) \subseteq ForGood /\ c \in proved)
  /\ (call[c] = "proves" /\ call'[c] = "runs") => Moving(c) = {}]_vars
NoCloseUnderLease == [][\A p \in up \ up' : HeldBy(p) = {}]_vars
=============================================================================
