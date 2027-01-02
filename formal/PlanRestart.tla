----------------------------- MODULE PlanRestart -----------------------------
(***************************************************************************)
(* One plugin is to be replaced by other code: that is planned with `from`,*)
(* somebody agrees, and the process may restart, perhaps with other code,  *)
(* before it is applied. Meanwhile the list may get another value, by      *)
(* another approved change, or an operator gives the plugin one that is in *)
(* no list and so is gone after a restart. The version never changes, and  *)
(* a plan shows no value.                                                  *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   ReconcilePlan.ts: mismatchesAcrossRuns, unlikeFrom, makePlanning *)
EXTENDS Naturals
CONSTANTS Mutant, LastRevision, LastRun
Two == {1, 2}

VARIABLES
  digests,         \* whether the code says which it is
  old, new,        \* the code that this process has for the plugin in place, and for the one to come
  list,            \* the value in the list that the application keeps
  up, has, had,    \* whether the plugin is installed yet, its value, and the one that it had before
  run, rev,        \* which run of the process it is, and the revision of the host
  step,            \* of the change: "none" | "agreed" | "again" | "compared" | "applied" | "stale"
  plan, from,      \* what was agreed to, and the list that it was planned from
  again,           \* the plan that is made before it is applied
  saw, did         \* what there really was when it was planned, and when it was applied
vars == <<digests, old, new, list, up, has, had, run, rev, step, plan, from, again, saw, did>>
Nothing == [run |-> 0]
Real == [has |-> has, old |-> old, new |-> new]
(* In one step with what it reads of the host. *)
InPlace(value) == up /\ (has = value \/ (Mutant = "looks-twice" /\ had = value))
Planned(value) == [run |-> run, rev |-> rev, up |-> up, old |-> IF digests THEN old ELSE 0, new |-> IF digests THEN new ELSE 0, inPlace |-> InPlace(value)]

Init ==
  /\ digests \in BOOLEAN /\ old = 1 /\ new = 1 /\ list = 1 /\ up = TRUE /\ has = 1 /\ had = 1 /\ run = 1 /\ rev = 0
  /\ step = "none" /\ plan = Nothing /\ from = 0 /\ again = Nothing /\ saw = Nothing /\ did = Nothing

Quiet == UNCHANGED <<digests, old, new, run, up, step, plan, from, again, saw, did>>
Gets(v) == up /\ rev < LastRevision /\ v # has /\ has' = v /\ had' = has /\ rev' = rev + 1
AnotherChange == \E v \in Two : Gets(v) /\ list' = v /\ Quiet
Operator == \E v \in Two : Gets(v) /\ UNCHANGED list /\ Quiet
(* What is under way in the process is gone with it. *)
Restart ==
  /\ run < LastRun /\ run' = run + 1 /\ rev' = 0 /\ up' = FALSE /\ has' = 0 /\ had' = 0 /\ old' \in Two /\ new' \in Two
  /\ step' = (IF step \in {"again", "compared"} THEN "agreed" ELSE step) /\ UNCHANGED <<digests, list, plan, from, again, saw, did>>
BringBack ==
  /\ ~up /\ up' = TRUE /\ has' = list /\ had' = list /\ rev' = rev + 1
  /\ UNCHANGED <<digests, old, new, list, run, step, plan, from, again, saw, did>>

Host == UNCHANGED <<digests, old, new, list, up, has, had, run, rev>>
Plan == step = "none" /\ step' = "agreed" /\ plan' = Planned(list) /\ from' = list /\ saw' = Real /\ UNCHANGED <<again, did>> /\ Host
Again == step = "agreed" /\ step' = "again" /\ again' = Planned(from) /\ UNCHANGED <<plan, from, saw, did>> /\ Host

(* `mismatchesAcrossRuns` finds nothing. *)
Holds ==
  IF plan.run = again.run THEN [plan EXCEPT !.inPlace = TRUE] = [again EXCEPT !.inPlace = TRUE]
  ELSE /\ Mutant # "one-run-only" /\ plan.up = again.up /\ plan.old = again.old /\ plan.new = again.new
       /\ digests \/ Mutant = "trusts-version"
       /\ plan.inPlace \/ Mutant \in {"forgets-run", "asks-now-only"}
       /\ again.inPlace \/ Mutant = "forgets-run"
Compare == step = "again" /\ step' = (IF Holds THEN "compared" ELSE "stale") /\ UNCHANGED <<plan, from, again, saw, did>> /\ Host
(* `reconcile` with the new plan as `expect`, in one step with what it reads. *)
Apply ==
  /\ step = "compared" /\ UNCHANGED <<plan, from, again, saw>> /\ Host
  /\ IF again.run = run /\ again.rev = rev /\ again.up = up THEN step' = "applied" /\ did' = Real ELSE step' = "stale" /\ UNCHANGED did

Next == AnotherChange \/ Operator \/ Restart \/ BringBack \/ Plan \/ Again \/ Compare \/ Apply
Spec == Init /\ [][Next]_vars

(* What is applied is what was agreed to: the same code, in place of the same code with the same value (INV-BR-043). *)
AsAgreed == step = "applied" => did = saw
(* A restart that changed nothing costs no approval, when the code says which it is (BEH-BR-320). *)
Survives == step = "again" /\ digests /\ plan.inPlace /\ again.inPlace /\ again.rev = rev /\ Real = saw /\ again.run > plan.run => Holds
=============================================================================
