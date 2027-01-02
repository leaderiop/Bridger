----------------------------- MODULE PlanRestart -----------------------------
(***************************************************************************)
(* One plugin is to be replaced by other code. Somebody plans that,        *)
(* somebody agrees, and the process may restart, perhaps with other code,  *)
(* before it is applied. Meanwhile the list may get another value, by      *)
(* another approved change, or an operator gives the plugin one that is in *)
(* no list and so is gone after a restart. The version never changes, and  *)
(* a plan shows no value.                                                  *)
(* Rule is how a plan of another run is taken:                             *)
(*   "never"    it is stale, as today                                      *)
(*   "ignore"   as if only the id of the host and the revisions differed   *)
(*   "list"     and the application finds the list that it has unchanged   *)
(*   "nothing"  and the list of then had nothing to do, both then and now  *)
(*   "unpinned" the same, without a look at whether both are of one moment *)
(*   "trusting" as "nothing", and code without a digest is taken as it is  *)
(***************************************************************************)
EXTENDS Naturals
CONSTANTS Rule, Last
Two == {1, 2}

VARIABLES
  digests,                \* whether the code says which it is
  old, new,               \* the code that this process has for the plugin in place, and for the one to come
  list,                   \* the value in the list that the application keeps
  up, has,                \* whether the plugin is installed yet, and its value
  run, rev,               \* which run of the process it is, and the revision of the host
  step,                   \* of the change: "none" | "planned" | "agreed" | "again" | "compared" | "applied" | "stale"
  plan, then,             \* what was agreed to, and the list of that time with whether it had nothing to do
  again,                  \* the plan that is made before it is applied
  saw, did                \* what there really was when it was planned, and when it was applied
vars == <<digests, old, new, list, up, has, run, rev, step, plan, then, again, saw, did>>
None == [run |-> 0, rev |-> 0]
Real == [has |-> has, old |-> old, new |-> new]
Shown == [run |-> run, rev |-> rev, up |-> up, old |-> IF digests THEN old ELSE 0, new |-> IF digests THEN new ELSE 0]

Init ==
  /\ digests \in BOOLEAN /\ old = 1 /\ new = 1 /\ list = 1 /\ up = TRUE /\ has = 1 /\ run = 1 /\ rev = 0
  /\ step = "none" /\ plan = None /\ then = None /\ again = None /\ saw = None /\ did = None

Env == UNCHANGED <<step, plan, then, again, saw, did, digests>>
AnotherChange == up /\ rev < Last /\ \E v \in Two \ {has} : has' = v /\ list' = v /\ rev' = rev + 1 /\ UNCHANGED <<old, new, up, run>> /\ Env
Operator == up /\ rev < Last /\ \E v \in Two \ {has} : has' = v /\ rev' = rev + 1 /\ UNCHANGED <<old, new, list, up, run>> /\ Env
(* What is under way in the process is gone with it. *)
Restart ==
  /\ run < 3 /\ run' = run + 1 /\ rev' = 0 /\ up' = FALSE /\ has' = 0 /\ old' \in Two /\ new' \in Two
  /\ step' = (CASE step = "planned" -> "none" [] step \in {"again", "compared"} -> "agreed" [] OTHER -> step)
  /\ UNCHANGED <<list, plan, then, again, saw, did, digests>>
BringBack == ~up /\ up' = TRUE /\ has' = list /\ rev' = rev + 1 /\ UNCHANGED <<old, new, list, run>> /\ Env

Host == UNCHANGED <<digests, old, new, list, up, has, run, rev>>
NothingToDo(value) == up /\ has = value
Plan == step = "none" /\ up /\ step' = "planned" /\ plan' = Shown /\ saw' = Real /\ UNCHANGED <<then, again, did>> /\ Host
(* The second look: does the list in place have nothing to do? *)
Look ==
  /\ step = "planned" /\ step' = "agreed"
  /\ then' = [list |-> list, holds |-> NothingToDo(list) /\ (Rule = "unpinned" \/ rev = plan.rev)]
  /\ UNCHANGED <<plan, again, saw, did>> /\ Host
Again == step = "agreed" /\ step' = "again" /\ again' = Shown /\ UNCHANGED <<plan, then, saw, did>> /\ Host

SameCode == (digests \/ Rule \in {"trusting", "ignore", "list"}) /\ plan.old = again.old /\ plan.new = again.new
Holds ==
  IF plan.run = again.run THEN plan = again
  ELSE /\ Rule # "never" /\ plan.up = again.up /\ SameCode
       /\ CASE Rule = "ignore" -> TRUE
            [] Rule = "list" -> list = then.list
            [] OTHER -> then.holds /\ NothingToDo(then.list) /\ (Rule = "unpinned" \/ rev = again.rev)
Compare == step = "again" /\ step' = (IF Holds THEN "compared" ELSE "stale") /\ UNCHANGED <<plan, then, again, saw, did>> /\ Host
(* `reconcile` with the new plan as `expect`, in one step with what it reads. *)
Apply ==
  /\ step = "compared" /\ UNCHANGED <<plan, then, again, saw>> /\ Host
  /\ IF again = Shown THEN step' = "applied" /\ did' = Real ELSE step' = "stale" /\ UNCHANGED did

Next == AnotherChange \/ Operator \/ Restart \/ BringBack \/ Plan \/ Look \/ Again \/ Compare \/ Apply
Spec == Init /\ [][Next]_vars

(* What is applied is what was agreed to: the same code, in place of the same code with the same value. Code without a digest was never bound within one run either, but there it cannot change. *)
AsAgreed == step = "applied" => did = saw
(* It is of use: a restart that changed nothing costs no approval, unless the code does not say which it is. *)
Survives == step = "again" /\ digests /\ up /\ then.holds /\ has = then.list /\ again.up /\ again.rev = rev /\ Real = saw /\ again.run > plan.run => Holds
=============================================================================
