---------------------------- MODULE MemberCall ----------------------------
(***************************************************************************)
(* One fiber that calls members of entries, which call others: listeners   *)
(* of the event bus (packages/core/src/EventBus.ts: blamed, invoke) and    *)
(* contributions (internal/memberCall.ts, for Broker.ts and Extensible.ts).*)
(* A defect goes outwards through them, and somebody is told whose it is   *)
(* (internal/blame.ts: asWorkOf, nobodys). Meanwhile an entry is removed.  *)
(* Mutant leaves out one guard; "none" is what the code does, and          *)
(* "separate" what it did before internal/blame.ts was there.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   internal/blame.ts: asWorkOf, streamAsWorkOf, nobodys
   internal/memberCall.ts: memberCalls
   internal/nested.ts: nested, nestedStream
   EventBus.ts: blamed, invoke *)
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS
  Bus,         \* the listeners
  Points,      \* the contributions
  Loops,       \* those of them that do nothing but call themselves
  Values,      \* what somebody can die with: two defects can have one value
  Deepest,     \* how many times an entry may run inside itself
  Outermost, Inner, Crashes, Removals,   \* how many calls from outside, calls from inside, crashes and removals there are at most
  Mutant, Nobody

Entries == Bus \cup Points
Endless == "endless"
Removed == "removed"

VARIABLES
  stack,    \* the calls that run, the innermost last: [e, as, via, told, passed, saw]
  air,      \* what goes outwards now: <<>> or <<[value, n]>>
  state,    \* entry -> "there" | "leaving" | "gone"
  left,     \* what is left of the bounds: [outer, inner, crash, again, gone]
  by,       \* defect n -> the call in whose work it arose, [e, at]: its entry and its place in the stack. Only the properties read it
  heard,    \* defect n -> the entries that were told, in order
  out,      \* those that have left the work in which they arose
  ever      \* the values that anybody was ever told of: only mutants read it
vars == <<stack, air, state, left, by, heard, out, ever>>

Top == stack[Len(stack)]
Runs(e) == {i \in DOMAIN stack : stack[i].e = e}
Quiet == air = <<>>
(* The bus and the extensible services each kept a memory of their own. *)
Kin(e) == IF e \in Bus THEN Bus ELSE Points

Init ==
  /\ stack = <<>> /\ air = <<>> /\ state = [e \in Entries |-> "there"]
  /\ left = [outer |-> Outermost, inner |-> Inner, crash |-> Crashes, again |-> 1, gone |-> Removals]
  /\ by = <<>> /\ heard = <<>> /\ out = {} /\ ever = {}

Frame(e, as, via) == [e |-> e, as |-> as, via |-> via, told |-> {}, passed |-> {}, saw |-> {}]
NoOne == [e |-> Nobody, at |-> 0]
(* Somebody dies with a value for the first time, in the work `whose`. *)
Dies(v, whose) == /\ air' = <<[value |-> v, n |-> Len(by) + 1]>> /\ by' = Append(by, whose) /\ heard' = Append(heard, <<>>)
Lives == UNCHANGED <<air, by, heard>>

Guarded(as) == ~(Mutant = "stream-unguarded" /\ as = "stream")
(* A call: from outside, by the work of an entry, or through its `next`. *)
Enter(e, as, via) ==
  /\ Quiet /\ state[e] = "there"
  /\ IF stack = <<>> THEN via = "call" /\ left.outer > 0 /\ left' = [left EXCEPT !.outer = @ - 1]
     ELSE IF Top.e \in Loops THEN e = Top.e /\ as = Top.as /\ via = "call" /\ UNCHANGED left
     ELSE /\ left.inner > 0 /\ as = Top.as /\ left' = [left EXCEPT !.inner = @ - 1]
          /\ via = "next" => e \in Kin(Top.e)
  /\ Cardinality(Runs(e)) <= Deepest                                \* without the guard this goes on: here it stands still for ever
  /\ stack' = Append(stack, Frame(e, as, via))
  /\ IF Cardinality(Runs(e)) = Deepest /\ Guarded(as) THEN Dies(Endless, [e |-> e, at |-> Len(stack) + 1]) ELSE Lives
  /\ UNCHANGED <<state, out, ever>>
(* The work dies by itself. Of a value that it saw it cannot tell a second defect from the first. *)
Crash(v) ==
  /\ stack # <<>> /\ Quiet /\ left.crash > 0 /\ Top.e \notin Loops /\ v \notin {s[1] : s \in Top.saw}
  /\ left' = [left EXCEPT !.crash = @ - 1] /\ Dies(v, [e |-> Top.e, at |-> Len(stack)])
  /\ UNCHANGED <<stack, state, out, ever>>
RECURSIVE Asks(_)
(* The work that called the first of the chain which this one is in: `final`, and the member as it was, are its own. *)
Asks(i) == IF stack[i].via = "next" THEN Asks(i - 1) ELSE i - 1
(* What is behind the last `next` dies: the code of whoever dispatches, or of the owner of the service. *)
CrashBehind(v) ==
  /\ stack # <<>> /\ Quiet /\ left.crash > 0 /\ Top.e \notin Loops
  /\ LET a == Asks(Len(stack)) IN
     /\ \A i \in DOMAIN stack : i >= a => v \notin {s[1] : s \in stack[i].saw}
     /\ Dies(v, IF a = 0 THEN NoOne ELSE [e |-> stack[a].e, at |-> a])
  /\ left' = [left EXCEPT !.crash = @ - 1]
  /\ stack' = [stack EXCEPT ![Len(stack)].passed = @ \cup {v}]
  /\ UNCHANGED <<state, out, ever>>
(* The work catches it, *)
Catch ==
  /\ stack # <<>> /\ ~Quiet /\ Top.e \notin Loops /\ air' = <<>>
  /\ stack' = [stack EXCEPT ![Len(stack)].saw = {s \in @ : s[1] # air[1].value} \cup {<<air[1].value, air[1].n>>}]
  /\ UNCHANGED <<state, left, by, heard, out, ever>>
(* and may die with it again, as after some cleanup. *)
Again ==
  /\ stack # <<>> /\ Quiet /\ left.again > 0 /\ left' = [left EXCEPT !.again = @ - 1]
  /\ \E s \in Top.saw : air' = <<[value |-> s[1], n |-> s[2]]>>
  /\ UNCHANGED <<stack, state, by, heard, out, ever>>
(* One that only calls itself is passed over in the end, once it is taken away. *)
Return == stack # <<>> /\ Quiet /\ (Top.e \in Loops => state[Top.e] # "there") /\ stack' = SubSeq(stack, 1, Len(stack) - 1) /\ UNCHANGED <<air, state, left, by, heard, out, ever>>

(* ---- asWorkOf: the defect leaves the innermost work ---- *)
IsOwn(f, v) ==
  CASE Mutant = "separate" -> v \notin f.passed /\ ~(<<Kin(f.e), v>> \in ever /\ (f.e \in Bus \/ v = Endless))
    [] Mutant = "for-ever" -> v \notin f.passed /\ <<Entries, v>> \notin ever
    [] Mutant = "lays-next" -> v \notin f.told
    [] OTHER -> v \notin f.told \cup f.passed
Leave ==
  /\ stack # <<>> /\ ~Quiet
  /\ LET f == Top v == air[1].value n == air[1].n rest == SubSeq(stack, 1, Len(stack) - 1) own == IsOwn(f, v)
         isTold == own \/ v \in f.told IN
     /\ heard' = IF own THEN [heard EXCEPT ![n] = Append(@, f.e)] ELSE heard
     /\ ever' = IF own /\ Mutant \in {"separate", "for-ever"} THEN ever \cup {<<Kin(f.e), v>>, <<Entries, v>>} ELSE ever
     /\ stack' = IF rest = <<>> THEN rest ELSE
          [rest EXCEPT ![Len(rest)].told = IF isTold /\ Mutant # "keeps-it" THEN @ \cup {v} ELSE @,
                       ![Len(rest)].passed = IF f.via = "next" THEN @ \cup {v} ELSE @]
     /\ air' = IF rest = <<>> THEN <<>> ELSE air
     /\ out' = IF by[n].at = Len(stack) THEN out \cup {n} ELSE out
  /\ UNCHANGED <<state, left, by>>

(* ---- an entry has to go ---- *)
(* `nobodys`: it is known, and nobody was told. *)
Marked(s) == IF s = <<>> \/ Mutant = "blames-removed" THEN s ELSE [s EXCEPT ![Len(s)].told = @ \cup {Removed}]
Known(e) == CASE Mutant = "separate" /\ e \in Bus -> ever \cup {<<Bus, Removed>>}
             [] Mutant = "for-ever" -> ever \cup {<<Entries, Removed>>}
             [] OTHER -> ever
(* Only while a call runs: with none it would leave a model with one entry less. *)
Remove(e) ==
  /\ stack # <<>> /\ state[e] = "there" /\ left.gone > 0 /\ left' = [left EXCEPT !.gone = @ - 1]
  /\ state' = [state EXCEPT ![e] = "leaving"] /\ UNCHANGED <<stack, air, by, heard, out, ever>>
Holds(e) == \E i \in Runs(e) : ~(Mutant = "lets-go-early" /\ stack[i].as = "stream")
Close(e) == state[e] = "leaving" /\ ~Holds(e) /\ state' = [state EXCEPT ![e] = "gone"] /\ UNCHANGED <<stack, air, left, by, heard, out, ever>>
(* It has waited long enough: what runs inside the first call of it is interrupted, and whoever made that call gets a defect. *)
Revoke(e) ==
  /\ state[e] = "leaving" /\ Runs(e) # {} /\ state' = [state EXCEPT ![e] = "gone"]
  /\ LET i == CHOOSE i \in Runs(e) : \A j \in Runs(e) : i <= j
         rest == SubSeq(stack, 1, i - 1) IN
     /\ stack' = Marked(rest)
     /\ IF rest = <<>> THEN air' = <<>> /\ UNCHANGED <<by, heard>> ELSE Dies(Removed, NoOne)
     /\ ever' = Known(e)
  /\ UNCHANGED <<left, out>>
(* A dispatch has found the listener, which is gone when its turn comes. A contribution would be passed over, unless it is
   required: then the call dies as that of a listener does (BEH-BR-168). *)
CallGone(e) ==
  /\ stack # <<>> /\ Quiet /\ e \in Bus /\ state[e] # "there" /\ Top.e \notin Loops /\ left.inner > 0
  /\ left' = [left EXCEPT !.inner = @ - 1] /\ stack' = Marked(stack) /\ Dies(Removed, NoOne)
  /\ ever' = Known(e)
  /\ UNCHANGED <<state, out>>

Calls == \/ \E e \in Entries, as \in {"effect", "stream"}, via \in {"call", "next"} : Enter(e, as, via)
         \/ \E v \in Values : Crash(v) \/ CrashBehind(v)
         \/ Catch \/ Again \/ Return \/ Leave \/ \E e \in Bus : CallGone(e)
Next == Calls \/ \E e \in Entries : Remove(e) \/ Close(e) \/ Revoke(e)
Spec == Init /\ [][Next]_vars /\ WF_vars(Calls)

(* Nobody hears of a defect twice, nor of one that is not its own (BEH-BR-142, 168). *)
NoOneElse == \A n \in DOMAIN heard : heard[n] \in {<<>>, <<by[n].e>>}
(* And somebody does, of each that has gone all the way out of its work, so not of what is nobody's. *)
SomebodyHears == \A n \in out : heard[n] # <<>>
(* No entry is let go while a member of it runs, a stream included (BEH-BR-166, 168). *)
HeldWhileItRuns == \A e \in Entries : state[e] = "gone" => Runs(e) = {}
(* Each call from outside ends, also of what only calls itself (BEH-BR-168). *)
CallsEnd == stack # <<>> ~> stack = <<>>
=============================================================================
