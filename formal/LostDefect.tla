----------------------------- MODULE LostDefect -----------------------------
(***************************************************************************)
(* One call that is interrupted, and breaks as it cleans up: who hears of  *)
(* it. A caller runs the work 1 of somebody, such as a listener. It makes  *)
(* one call 2: of somebody else ("named", such as an extension), by `use`  *)
(* of a service ("plain": what breaks in it is the work of 1), or of what  *)
(* is behind its `next` ("behind": the code of the caller). Work may have  *)
(* a limit, and may never end once it is interrupted.                      *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   internal/blame.ts: asWorkOf, streamAsWorkOf
   internal/ownTime.ts: ownTime
   internal/diedOf.ts: diedOf
   Lease.ts: leasing
   EventBus.ts: awaited *)
EXTENDS Naturals, Sequences
CONSTANTS Mutant, Nobody
Levels == {1, 2}

VARIABLES
  kind, limited,   \* of this run: what 2 is, and which of them have a limit
  st,              \* level -> "none" | "runs" | "cleans" | "over". It cleans up once it is interrupted
  timeUp,          \* level -> it was interrupted as its time was up
  left,            \* level -> whoever waited for it does not any more
  asked,           \* the caller was interrupted
  cause,           \* level -> the defects that it has so far, each named by the level that it arose in
  knows,           \* level -> those of them that somebody inside was told of
  got,             \* those that the caller ends with
  broke, caught,   \* those that there were, and that 1 has caught
  heard            \* defect -> who was told of it, in order
vars == <<kind, limited, st, timeUp, left, asked, cause, knows, got, broke, caught, heard>>

Named(i) == i = 1 \/ kind = "named"
Owner(d) == IF Named(d) THEN d ELSE IF kind = "plain" THEN 1 ELSE Nobody
Cleans(i) == st[i] = "cleans"
(* 1 goes on when its call has ended, or is given up. *)
Free(i) == i = 2 \/ st[2] \in {"none", "over"} \/ left[2]

Init ==
  /\ kind \in {"named", "plain", "behind"} /\ limited \in SUBSET Levels
  /\ st = <<"runs", "none">> /\ timeUp = <<FALSE, FALSE>> /\ left = <<FALSE, FALSE>> /\ asked = FALSE
  /\ cause = <<{}, {}>> /\ knows = <<{}, {}>> /\ got = {} /\ broke = {} /\ caught = {} /\ heard = <<(<<>>), (<<>>)>>

(* `asWorkOf`, in the fiber of the work: whoever's work it is, is told of what nobody inside was told of, and is not from behind `next`. *)
Behind(i, ds) == IF kind # "behind" \/ (Mutant = "blames-behind" /\ Cleans(i)) THEN {} ELSE ds \cap {2}
Tells(i, ds) ==
  CASE ~Named(i) -> {}
    [] Mutant = "only-awaited" /\ Cleans(i) -> {}
    [] Mutant = "told-from-outside" /\ Cleans(i) -> ds \ Behind(i, ds)
    [] OTHER -> ds \ (knows[i] \cup Behind(i, ds))
(* What 2 ends with gets to 1, also when 1 is interrupted meanwhile (`leasing`, `diedOf`). When its time was up, 1 gets a defect that says so. *)
Passes == ~left[2] /\ ~(timeUp[2] /\ kind = "named") /\ ~(Cleans(1) /\ Mutant = "drops-inner")
(* What 1 ends with gets to the caller, also to one that has left and still waits for the cleanup (`ownTime`). *)
Returns == ~left[1] /\ ~timeUp[1] /\ ~(asked /\ 1 \in limited /\ Mutant = "drops-for-gone")

End(i, ds) ==
  LET t == Tells(i, ds) IN
  /\ st' = [st EXCEPT ![i] = "over"] /\ broke' = broke \cup ds
  /\ heard' = [d \in Levels |-> IF d \in t THEN Append(heard[d], i) ELSE heard[d]]
  /\ IF i = 1 THEN got' = (IF Returns THEN ds ELSE {}) /\ UNCHANGED <<cause, knows, caught>>
     ELSE /\ UNCHANGED got /\ knows' = [knows EXCEPT ![1] = @ \cup t]
          /\ \/ cause' = (IF Passes THEN [cause EXCEPT ![1] = @ \cup ds] ELSE cause) /\ UNCHANGED caught
             \/ ds # {} /\ Passes /\ ~Cleans(1) /\ caught' = caught \cup ds /\ UNCHANGED cause
  /\ UNCHANGED <<kind, limited, timeUp, left, asked>>
(* It ends by itself, or has cleaned up. Either way it may break. *)
Ends(i) == st[i] \in {"runs", "cleans"} /\ Free(i) /\ \E own \in {{}, {i}} : End(i, cause[i] \cup own)

Quiet == UNCHANGED <<kind, limited, cause, knows, got, broke, caught, heard>>
Call == st[1] = "runs" /\ st[2] = "none" /\ st' = [st EXCEPT ![2] = "runs"] /\ Quiet /\ UNCHANGED <<timeUp, left, asked>>
Interrupt(i) == st[i] = "runs" /\ st' = [st EXCEPT ![i] = "cleans"]
(* What is behind `next` has no limit here, and is not the time of 1. *)
TimeUp(i) ==
  /\ i \in limited /\ (kind = "behind" => i = 1 /\ st[2] # "runs")
  /\ Interrupt(i) /\ timeUp' = [timeUp EXCEPT ![i] = TRUE] /\ Quiet /\ UNCHANGED <<left, asked>>
Leave == ~asked /\ Interrupt(1) /\ asked' = TRUE /\ Quiet /\ UNCHANGED <<timeUp, left>>
GoesAlong == Cleans(1) /\ Interrupt(2) /\ Quiet /\ UNCHANGED <<timeUp, left, asked>>
(* The grace has passed. `use` waits for the end, also with a limit. *)
GiveUp(i) == Cleans(i) /\ i \in limited /\ Named(i) /\ ~left[i] /\ left' = [left EXCEPT ![i] = TRUE] /\ Quiet /\ UNCHANGED <<st, timeUp, asked>>

Next == Call \/ Leave \/ GoesAlong \/ \E i \in Levels : Ends(i) \/ TimeUp(i) \/ GiveUp(i)
(* Nobody has to end: only limits pass, and an interruption gets where it has to. *)
Spec == Init /\ [][Next]_vars /\ WF_vars(GoesAlong) /\ \A i \in Levels : WF_vars(TimeUp(i)) /\ WF_vars(GiveUp(i))

(* Of a defect nobody hears twice, nor anybody but the one whose work it is (BEH-BR-142, 168). *)
ToldOnce == \A d \in Levels : heard[d] \in {<<>>, <<Owner(d)>>}
(* And that one does once the work is over, whether or not anybody still waits for it, unless the work has caught it. *)
OwnerHears == \A d \in broke \ caught : Owner(d) # Nobody /\ st[Owner(d)] = "over" => heard[d] # <<>>
(* What is of the caller gets to the caller, for as long as they wait (BEH-BR-084). *)
CallerGets == \A d \in broke \ caught : Owner(d) = Nobody /\ st[1] = "over" /\ ~left[1] /\ ~timeUp[1] => d \in got
(* A caller gets back from work with a limit, also when that never ends, once it has run into its limit or the caller has left. *)
GetsBack == (1 \in limited /\ Cleans(1)) ~> (st[1] = "over" \/ left[1])
=============================================================================
