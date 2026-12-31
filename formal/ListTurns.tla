----------------------------- MODULE ListTurns -----------------------------
(***************************************************************************)
(* Lists of one realm that take turns while their callers hold plugins     *)
(* (packages/core/src/Reconcile.ts: inTurn, awaiting, heldAgainst,         *)
(* applyWhole; Settling.ts: stuckOn). A plugin that a caller holds closes only *)
(* once that caller lets go, which it does only after its call has ended.  *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS Callers, Plugins, Mutant, None

VARIABLES
  holds,    \* caller -> the plugins it holds until its call has ended
  stops,    \* caller -> the plugins that its list stops, one after another
  whole,    \* caller -> whether the list is applied as a whole ("undo")
  queue,    \* the calls in the order in which they came; the first has its turn
  call,     \* caller -> "idle" | "queued" | "runs" | "undoes" | the outcome: "applied" | "refused" | "rolled back"
  awaited,  \* the plugin that the list whose turn it is waits for, or None
  done,     \* caller -> the plugins that its list has stopped
  rejected, \* caller -> those that it could not
  up        \* the plugins that run
vars == <<holds, stops, whole, queue, call, awaited, done, rejected, up>>

Over == {"applied", "refused", "rolled back"}
Open(c) == call[c] \notin Over
(* Whose lease keeps the plugin from closing: that of a caller whose call has ended is given back. *)
HeldBy(p) == {c \in Callers : Open(c) /\ p \in holds[c]}
Turn(c) == queue # <<>> /\ Head(queue) = c
Left(c) == stops[c] \ (done[c] \cup rejected[c])

Init ==
  /\ holds \in [Callers -> SUBSET Plugins] /\ stops \in [Callers -> SUBSET Plugins] /\ whole \in [Callers -> BOOLEAN]
  /\ queue = <<>> /\ call = [c \in Callers |-> "idle"] /\ awaited = None
  /\ done = [c \in Callers |-> {}] /\ rejected = [c \in Callers |-> {}] /\ up = Plugins

Ask(c) == /\ call[c] = "idle" /\ call' = [call EXCEPT ![c] = "queued"] /\ queue' = Append(queue, c)
          /\ UNCHANGED <<holds, stops, whole, awaited, done, rejected, up>>

Without(c) == SelectSeq(queue, LAMBDA x : x # c)
(* The list that has its turn waits for a plugin that this caller holds. *)
Stuck(c) == awaited # None /\ c \in HeldBy(awaited)
GiveUpTurn(c) ==
  /\ Mutant # "blind-queue"
  /\ call[c] = "queued" /\ ~Turn(c) /\ Stuck(c)
  /\ call' = [call EXCEPT ![c] = "refused"] /\ queue' = Without(c)
  /\ UNCHANGED <<holds, stops, whole, awaited, done, rejected, up>>

(* A list that is applied as a whole looks first at whether the caller is in its own way. *)
Begin(c) ==
  /\ call[c] = "queued" /\ Turn(c)
  /\ IF whole[c] /\ stops[c] \cap up \cap holds[c] # {} /\ Mutant # "no-look-ahead"
       THEN call' = [call EXCEPT ![c] = "refused"] /\ queue' = Tail(queue)
       ELSE call' = [call EXCEPT ![c] = "runs"] /\ UNCHANGED queue
  /\ UNCHANGED <<holds, stops, whole, awaited, done, rejected, up>>

(* Each change is an ordinary operation: it refuses what would wait for its own caller. *)
Reject(c) ==
  /\ call[c] = "runs" /\ awaited = None /\ Mutant # "no-refusal"
  /\ \E p \in Left(c) \cap holds[c] :
       /\ rejected' = [rejected EXCEPT ![c] = @ \cup {p}]
       /\ call' = [call EXCEPT ![c] = IF whole[c] THEN "undoes" ELSE @]
  /\ UNCHANGED <<holds, stops, whole, queue, awaited, done, up>>
Stop(c) ==
  /\ call[c] = "runs" /\ awaited = None
  /\ \E p \in Left(c) : (p \notin holds[c] \/ Mutant = "no-refusal") /\ awaited' = p
  /\ UNCHANGED <<holds, stops, whole, queue, call, done, rejected, up>>
Closed(c) ==
  /\ call[c] = "runs" /\ awaited # None /\ HeldBy(awaited) = {}
  /\ up' = up \ {awaited} /\ done' = [done EXCEPT ![c] = @ \cup {awaited}] /\ awaited' = None
  /\ UNCHANGED <<holds, stops, whole, queue, call, rejected>>

(* A change that is not possible for any other reason, or a plugin that does not start. *)
Fail(c) == /\ call[c] = "runs" /\ whole[c] /\ awaited = None /\ call' = [call EXCEPT ![c] = "undoes"]
           /\ UNCHANGED <<holds, stops, whole, queue, awaited, done, rejected, up>>
End(c) ==
  /\ call[c] = "runs" /\ awaited = None /\ Left(c) = {}
  /\ call' = [call EXCEPT ![c] = "applied"] /\ queue' = Tail(queue)
  /\ UNCHANGED <<holds, stops, whole, awaited, done, rejected, up>>
TakeBack(c) ==
  /\ call[c] = "undoes"
  /\ up' = up \cup done[c] /\ call' = [call EXCEPT ![c] = "rolled back"] /\ queue' = Tail(queue)
  /\ UNCHANGED <<holds, stops, whole, awaited, done, rejected>>

Step(c) == GiveUpTurn(c) \/ Begin(c) \/ Reject(c) \/ Stop(c) \/ Closed(c) \/ End(c) \/ TakeBack(c)
Next == \E c \in Callers : Ask(c) \/ Step(c) \/ Fail(c)
(* Nobody holds a plugin for ever: here that is until a call has ended, so each is made. *)
Spec == Init /\ [][Next]_vars /\ \A c \in Callers : WF_vars(Step(c)) /\ WF_vars(Ask(c))

(* Every call that was made ends, so nobody waits for itself through somebody else's list (INV-BR-016). *)
ListsEnd == \A c \in Callers : call[c] = "queued" ~> call[c] \in Over
(* Nobody passes the list whose turn it is. *)
OneAtATime == \A c \in Callers : call[c] \in {"runs", "undoes"} => Turn(c)
(* A list that is refused as a whole has changed nothing: one that its caller was in the way of from the start is not even begun (INV-BR-048). *)
RefusedChangesNothing == \A c \in Callers : call[c] = "refused" => done[c] = {}
WholeSeesItself == \A c \in Callers : whole[c] => rejected[c] = {}
NoCloseUnderLease == [][\A p \in up \ up' : HeldBy(p) = {}]_vars
=============================================================================
