----------------------------- MODULE LostDefect -----------------------------
(* A caller runs the work 1 of somebody, such as a listener, which makes one call 2: of somebody else ("named", such as an   *)
(* extension), or by `use` of a service ("plain": what goes wrong in it is the work of 1). Each may have a limit, may be     *)
(* interrupted, and may break, in its body or as it cleans up. Cleaning up may never end.                                    *)
EXTENDS Naturals, Sequences
CONSTANT Variant   \* "chosen"; "main"; "drops-child": only the telling is changed; "observer": whoever gives a call up tells of what it ends with
Levels == {1, 2}
VARIABLES
  kind, limited,   \* of this run: what 2 is, and which of them have a limit
  st,              \* level -> "none" | "runs" | "cleans" | "over"
  timeUp,          \* level -> it was interrupted as its time was up
  left,            \* level -> whoever waited for it does not any more
  asked,           \* the caller was interrupted
  cause,           \* level -> the defects that it ends with, each named by the level that it arose in
  knows,           \* level -> those of them that somebody inside was told of
  broke, caught, heard
vars == <<kind, limited, st, timeUp, left, asked, cause, knows, broke, caught, heard>>

Named(i) == i = 1 \/ kind = "named"
Owner(d) == IF Named(d) THEN d ELSE 1
Init ==
  /\ kind \in {"named", "plain"} /\ limited \in SUBSET Levels
  /\ st = <<"runs", "none">> /\ timeUp = <<FALSE, FALSE>> /\ left = <<FALSE, FALSE>> /\ asked = FALSE
  /\ cause = <<{}, {}>> /\ knows = <<{}, {}>> /\ broke = {} /\ caught = {} /\ heard = <<(<<>>), (<<>>)>>

Cut(i) == st[i] = "cleans"
Free(i) == i = 2 \/ st[2] \in {"none", "over"} \/ left[2]

Tells(i, ds) ==
  IF ~Named(i) THEN {}
  ELSE CASE Variant = "main" -> IF Cut(i) THEN {} ELSE ds \ knows[i]
         [] Variant = "observer" /\ Cut(i) -> ds
         [] OTHER -> ds \ knows[i]
Passes(i) ==                                    \* whether what 2 ends with gets to 1
  /\ i = 2 /\ ~left[2]
  /\ ~(timeUp[2] /\ Named(2))                  \* then 1 gets a defect that says so in its place
  /\ ~(Cut(1) /\ Variant \in {"main", "drops-child"})
End(i, ds) ==
  LET t == Tells(i, ds) IN
  /\ st' = [st EXCEPT ![i] = "over"]
  /\ heard' = [d \in Levels |-> IF d \in t THEN Append(heard[d], i) ELSE heard[d]]
  /\ broke' = broke \cup ds
  /\ IF Passes(i) /\ ds # {}
     THEN \/ /\ cause' = [cause EXCEPT ![1] = @ \cup ds] /\ knows' = [knows EXCEPT ![1] = @ \cup t] /\ UNCHANGED caught
          \/ /\ ~Cut(1) /\ caught' = caught \cup ds /\ UNCHANGED <<cause, knows>>
     ELSE /\ UNCHANGED <<cause, caught>> /\ knows' = IF i = 2 THEN [knows EXCEPT ![1] = @ \cup t] ELSE knows
  /\ UNCHANGED <<kind, limited, timeUp, left, asked>>

Call == st[1] = "runs" /\ st[2] = "none" /\ st' = [st EXCEPT ![2] = "runs"] /\ UNCHANGED <<kind, limited, timeUp, left, asked, cause, knows, broke, caught, heard>>
Body(i) == st[i] = "runs" /\ Free(i) /\ \E own \in {{}, {i}} : End(i, cause[i] \cup own)
Stop(i) == st[i] = "runs" /\ st' = [st EXCEPT ![i] = "cleans"]
TimeUp(i) == i \in limited /\ Stop(i) /\ timeUp' = [timeUp EXCEPT ![i] = TRUE] /\ UNCHANGED <<kind, limited, left, asked, cause, knows, broke, caught, heard>>
Leave == ~asked /\ Stop(1) /\ asked' = TRUE /\ UNCHANGED <<kind, limited, timeUp, left, cause, knows, broke, caught, heard>>
Follow == Cut(1) /\ Stop(2) /\ UNCHANGED <<kind, limited, timeUp, left, asked, cause, knows, broke, caught, heard>>
Clean(i) == Cut(i) /\ Free(i) /\ \E own \in {{}, {i}} : End(i, cause[i] \cup own)
(* `use` waits for the end, also with a limit. *)
Grace(i) == Cut(i) /\ i \in limited /\ Named(i) /\ ~left[i] /\ left' = [left EXCEPT ![i] = TRUE] /\ UNCHANGED <<kind, limited, st, timeUp, asked, cause, knows, broke, caught, heard>>

Next == Call \/ Leave \/ Follow \/ \E i \in Levels : Body(i) \/ TimeUp(i) \/ Clean(i) \/ Grace(i)
Spec == Init /\ [][Next]_vars /\ WF_vars(Follow) /\ \A i \in Levels : WF_vars(Grace(i)) /\ WF_vars(TimeUp(i))

(* Nobody hears of it twice, nor of what is not theirs. *)
Once == \A d \in Levels : heard[d] \in {<<>>, <<Owner(d)>>}
(* Once the work is over, its owner has heard of it, unless the work has caught it. *)
Heard == \A d \in broke \ caught : st[Owner(d)] = "over" => heard[d] # <<>>
(* A caller with a limit gets back, also when the cleaning up never ends. *)
Back == (1 \in limited) => <>(st[1] = "over" \/ left[1])
=============================================================================
