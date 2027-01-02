---------------------------- MODULE RealmFamily ----------------------------
(***************************************************************************)
(* One key of a family of realms: calls that use it, evictions by idleness *)
(* and by somebody who asks, leases that the family does not know of, and  *)
(* the close of its scope (packages/core/src: RealmFamily.ts, and          *)
(* `filled`, `whenReady` and `emptied` in internal/ownRealm.ts).           *)
(* What the host does for it is one step each: it puts the plugins in, or  *)
(* takes them and the realm out once nobody uses them.                     *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   RealmFamily.ts: family
   internal/ownRealm.ts: filled, whenReady, emptied *)
EXTENDS Naturals, FiniteSets
CONSTANTS
  Callers,     \* each calls `use` once
  Evicters,    \* each calls `evict` once
  Outside,     \* whether others lease from the realm, by its handle
  Limited,     \* whether `drain` ever passes
  Mutant

VARIABLES
  stage,    \* "absent" | "creating" | "in" | "refused" | "evicting" | "left"
  by,       \* who asked for the eviction that is, or was last: "idle" | "ask" | "close"
  before,   \* the stage that it began at
  list,     \* of the creation that is, or was last: "first" | "same" | "other", against what is in the realm
  jobs,     \* creations that run
  realm,    \* "none" | "empty" | "full"
  call,     \* caller -> "idle" | "waits" | "uses" | "again" (from inside its use it calls `use` once more) | "over"
  evict,    \* evicter -> "idle" | "waits" | "asked" | "over"
  lent,     \* whether somebody outside has a lease
  forced,   \* whether an eviction has taken a lease back that was not the close's to take
  scope     \* "open" | "closing" | "closed"
vars == <<stage, by, before, list, jobs, realm, call, evict, lent, forced, scope>>

Holders == {c \in Callers : call[c] \in {"waits", "uses", "again"}}
Leasing == {c \in Callers : call[c] \in {"uses", "again"}}
InUse == lent \/ Leasing # {}

Init ==
  /\ stage = "absent" /\ by = "idle" /\ before = "absent" /\ list = "first" /\ jobs = 0 /\ realm = "none"
  /\ call = [c \in Callers |-> "idle"] /\ evict = [e \in Evicters |-> "idle"]
  /\ lent = FALSE /\ forced = FALSE /\ scope = "open"

(* ---- `use` ---- *)
Call(c) == call[c] = "idle" /\ call' = [call EXCEPT ![c] = "waits"] /\ UNCHANGED <<stage, by, before, list, jobs, realm, evict, lent, forced, scope>>
Create == stage' = "creating" /\ jobs' = jobs + 1 /\ list' = IF stage = "left" THEN (IF Mutant = "other-list" THEN "other" ELSE "same") ELSE "first"
(* One round of `entered`. At "creating" and "evicting" it waits for the next stage. *)
Enter(c) ==
  /\ call[c] = "waits"
  /\ \/ scope # "open" /\ Mutant # "late-create" /\ call' = [call EXCEPT ![c] = "over"] /\ UNCHANGED <<stage, list, jobs>>
     \/ /\ scope = "open" \/ Mutant = "late-create"
        /\ \/ stage \in {"absent", "left"} /\ Create /\ UNCHANGED call
           \/ stage = "refused" /\ (IF Mutant = "tries-again" THEN Create /\ UNCHANGED call ELSE call' = [call EXCEPT ![c] = "over"] /\ UNCHANGED <<stage, list, jobs>>)
           \/ stage = "creating" /\ Mutant = "one-each" /\ jobs < 2 /\ Create /\ UNCHANGED call
           \/ stage = "in" /\ call' = [call EXCEPT ![c] = "uses"] /\ UNCHANGED <<stage, list, jobs>>
  /\ UNCHANGED <<by, before, realm, evict, lent, forced, scope>>
Again(c) == call[c] = "uses" /\ call' = [call EXCEPT ![c] = "again"] /\ UNCHANGED <<stage, by, before, list, jobs, realm, evict, lent, forced, scope>>
(* Who holds the member does not wait for its eviction: the host answers. *)
Ends(c) ==
  /\ \/ call[c] = "uses"
     \/ call[c] = "again" /\ (Mutant = "waits-for-own-eviction" => stage # "evicting")
  /\ call' = [call EXCEPT ![c] = "over"] /\ UNCHANGED <<stage, by, before, list, jobs, realm, evict, lent, forced, scope>>

(* ---- creation ---- *)
(* Definitions made anew replace those that run, which waits for who uses them. The same ones change nothing. *)
Created ==
  /\ stage = "creating" /\ ~(list = "other" /\ realm = "full" /\ InUse)
  /\ jobs' = jobs - 1
  /\ \/ stage' = "in" /\ realm' = "full"
     \/ list = "first" /\ stage' = "refused" /\ realm' \in {realm, "empty"}
  /\ UNCHANGED <<by, before, list, call, evict, lent, forced, scope>>

(* ---- eviction ---- *)
Evicting(who) == stage' = "evicting" /\ by' = who /\ before' = stage
Idle ==
  /\ stage \in {"in", "left"} /\ scope = "open" /\ (Holders = {} \/ Mutant = "blind-idle")
  /\ Evicting("idle") /\ UNCHANGED <<list, jobs, realm, call, evict, lent, forced, scope>>
Ask(e) == evict[e] = "idle" /\ scope = "open" /\ evict' = [evict EXCEPT ![e] = "waits"] /\ UNCHANGED <<stage, by, before, list, jobs, realm, call, lent, forced, scope>>
Evict(e) ==
  /\ evict[e] = "waits"
  /\ \/ stage = "absent" /\ evict' = [evict EXCEPT ![e] = "over"] /\ UNCHANGED <<stage, by, before>>
     \/ stage = "refused" /\ realm = "none" /\ stage' = "absent" /\ evict' = [evict EXCEPT ![e] = "over"] /\ UNCHANGED <<by, before>>
     \/ stage \in {"in", "left", "refused"} /\ realm # "none" /\ Evicting("ask") /\ evict' = [evict EXCEPT ![e] = "asked"]
  /\ UNCHANGED <<list, jobs, realm, call, lent, forced, scope>>
Told == evict' = [e \in Evicters |-> IF evict[e] = "asked" THEN "over" ELSE evict[e]]
Emptied ==
  /\ stage = "evicting" /\ ~InUse /\ stage' = "absent" /\ realm' = "none" /\ Told
  /\ UNCHANGED <<by, before, list, jobs, call, lent, forced, scope>>
(* The limit has passed. Only the close then takes back what is lent. *)
TimesOut ==
  /\ Limited /\ stage = "evicting" /\ InUse
  /\ IF by = "close" \/ Mutant = "revokes"
     THEN lent' = FALSE /\ call' = [c \in Callers |-> IF c \in Leasing THEN "over" ELSE call[c]] /\ forced' = (forced \/ by # "close") /\ UNCHANGED <<stage, evict>>
     ELSE stage' = (IF before = "refused" THEN "refused" ELSE "left") /\ Told /\ UNCHANGED <<lent, call, forced>>
  /\ UNCHANGED <<by, before, list, jobs, realm, scope>>

(* ---- the scope, and the others ---- *)
Close == scope = "open" /\ scope' = "closing" /\ UNCHANGED <<stage, by, before, list, jobs, realm, call, evict, lent, forced>>
CloseStep ==
  /\ scope = "closing"
  /\ \/ stage \in {"in", "left", "refused"} /\ realm # "none" /\ Evicting("close") /\ UNCHANGED scope
     \/ stage \in {"absent", "refused"} /\ realm = "none" /\ scope' = "closed" /\ UNCHANGED <<stage, by, before>>
     \/ stage = "creating" /\ Mutant = "deaf-close" /\ scope' = "closed" /\ UNCHANGED <<stage, by, before>>
  /\ UNCHANGED <<list, jobs, realm, call, evict, lent, forced>>
Lend == Outside /\ ~lent /\ realm = "full" /\ stage # "evicting" /\ lent' = TRUE /\ UNCHANGED <<stage, by, before, list, jobs, realm, call, evict, forced, scope>>
Return == lent /\ lent' = FALSE /\ UNCHANGED <<stage, by, before, list, jobs, realm, call, evict, forced, scope>>

Next ==
  \/ \E c \in Callers : Call(c) \/ Enter(c) \/ Again(c) \/ Ends(c)
  \/ \E e \in Evicters : Ask(e) \/ Evict(e)
  \/ Created \/ Idle \/ Emptied \/ TimesOut \/ Close \/ CloseStep \/ Lend \/ Return
(* Nobody has to call, to evict or to close, and who leases from outside may never let go. *)
Spec == Init /\ [][Next]_vars
  /\ \A c \in Callers : WF_vars(Enter(c)) /\ WF_vars(Ends(c))
  /\ \A e \in Evicters : SF_vars(Evict(e))  \* whoever waits for an eviction goes on at its end, and the next idle one is `idleAfter` away
  /\ WF_vars(Created) /\ WF_vars(Emptied) /\ WF_vars(TimesOut) /\ WF_vars(CloseStep)

OneCreation == jobs = (IF stage = "creating" THEN 1 ELSE 0)
NoUseCut == Leasing # {} => realm = "full"
NeverForced == ~forced
NothingLeft == scope = "closed" => realm = "none" /\ jobs = 0
IdleIsUnused == [][stage # "evicting" /\ stage' = "evicting" /\ by' = "idle" => Holders = {}]_vars
RefusedStays == [][stage = "refused" => stage' # "creating"]_vars
UsesEnd == \A c \in Callers : call[c] = "waits" ~> call[c] # "waits"
InsideEnds == \A c \in Callers : call[c] = "again" ~> call[c] = "over"
EvictionsEnd == \A e \in Evicters : evict[e] = "waits" ~> evict[e] = "over"
CloseEnds == scope = "closing" ~> scope = "closed"
=============================================================================
