----------------------------- MODULE ListRealm -----------------------------
(***************************************************************************)
(* A list that is applied as a whole ("undo") to a realm that is retired   *)
(* meanwhile, and whose name another realm then has, with plugins of the   *)
(* same ids (packages/core/src/Reconcile.ts). The list knows its realm by  *)
(* what it is and not by its name, at each step: when it gets its turn, as *)
(* it changes a plugin, as it takes that back, and as it waits. A second   *)
(* list for the same realm waits for its turn; its caller holds a plugin   *)
(* of the next realm.                                                      *)
(* Mutant leaves out one guard; "none" is what the code does, and          *)
(* "waits-by-name" and "stuck-by-name" what it did before CCR-BR-201.      *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Reconcile.ts: inTurn, awaiting, perform, takeBack, applyWhole, thereIn, toStand
   Reference.ts: within, namedIn, namedLike
   Observation.ts: standingOf
   Settling.ts: inTheWayOf, stuckOn
   Realm.ts: admitting *)
EXTENDS Naturals
CONSTANTS Plugins, Mutant   \* Plugins: those that the list brings

VARIABLES
  realm,   \* 1, 2 -> "none" | "open" | "retiring" | "gone"
  in,      \* realm -> plugin -> "none" | "starting" | "active" | "failed" | "stops"
  call,    \* of the list: "queued" | "runs" | "rests" | "undoes" | "looks" | the outcome: "unknown realm" | "applied" | "rolled back"
  todo,    \* what it still has to install
  made,    \* what it has installed and not yet taken back
  back,    \* what it waits for after that: all that it had installed
  other,   \* the second list: "queued" | "begins" (its turn has come) | "refused" (the one before it waits for its caller)
  holds    \* the plugin of the next realm that its caller holds, or "none"
vars == <<realm, in, call, todo, made, back, other, holds>>

Over == {"unknown realm", "applied", "rolled back"}
Moving(n, p) == in[n][p] \in {"starting", "stops"}
(* Whom an id means. *)
Means(mutant) == IF Mutant = mutant /\ realm[2] = "open" THEN 2 ELSE 1
Put(n, p, s) == in' = [in EXCEPT ![n][p] = s]

Init ==
  /\ realm = [n \in {1, 2} |-> IF n = 1 THEN "open" ELSE "none"] /\ in = [n \in {1, 2} |-> [p \in Plugins |-> "none"]]
  /\ call = "queued" /\ todo = Plugins /\ made = {} /\ back = {} /\ other = "queued" /\ holds = "none"

(* ---- the list ---- *)
(* Its turn has come: the wait for that may have been long. *)
Begin == /\ call = "queued" /\ call' = (IF realm[1] = "open" THEN "runs" ELSE "unknown realm")
         /\ UNCHANGED <<realm, in, todo, made, back, other, holds>>
(* Each change is approved first, which may take as long. What comes in has to be let in at that moment. *)
Install ==
  /\ call = "runs" /\ todo # {}
  /\ \E p \in todo : LET n == Means("installs-by-name") IN
       IF realm[n] = "open" /\ in[n][p] = "none"
         THEN Put(n, p, "starting") /\ made' = made \cup {p} /\ back' = back \cup {p} /\ todo' = todo \ {p} /\ UNCHANGED call
         ELSE call' = "undoes" /\ UNCHANGED <<in, todo, made, back>>
  /\ UNCHANGED <<realm, other, holds>>
Changed == call = "runs" /\ todo = {} /\ call' = "rests" /\ UNCHANGED <<realm, in, todo, made, back, other, holds>>
Quiet(n) == \A p \in back : ~Moving(n, p)
(* One that somebody has removed meanwhile is no failure of the list. *)
Rest ==
  /\ call = "rests" /\ Quiet(1)
  /\ call' = (IF \E p \in back : in[1][p] = "failed" THEN "undoes" ELSE "applied")
  /\ UNCHANGED <<realm, in, todo, made, back, other, holds>>
(* One that is gone by now has changed since: that is told, and nothing is done. *)
TakeBack ==
  /\ call = "undoes"
  /\ IF made = {} THEN call' = "looks" /\ UNCHANGED <<in, made>>
     ELSE \E p \in made : LET n == Means("undoes-by-name") IN
       made' = made \ {p} /\ (IF in[n][p] \in {"none", "stops"} THEN UNCHANGED in ELSE Put(n, p, "stops")) /\ UNCHANGED call
  /\ UNCHANGED <<realm, todo, back, other, holds>>
(* Whoever goes on after the failure finds all at rest. *)
LookBack ==
  /\ call = "looks" /\ Quiet(Means("waits-by-name"))
  /\ call' = "rolled back" /\ UNCHANGED <<realm, in, todo, made, back, other, holds>>

(* ---- the second list ---- *)
Turn ==
  /\ other = "queued"
  /\ \/ call \in Over /\ other' = "begins"
     \/ holds # "none" /\ Mutant = "stuck-by-name" /\ realm[2] = "open" /\ in[2][holds] = "stops" /\ call = "looks" /\ holds \in back /\ other' = "refused"
  /\ UNCHANGED <<realm, in, call, todo, made, back, holds>>

(* ---- everybody else ---- *)
Settles(n, p) ==
  /\ \/ in[n][p] = "starting" /\ (Put(n, p, "active") \/ Put(n, p, "failed"))
     \/ in[n][p] = "stops" /\ (n = 1 \/ holds # p \/ other # "queued") /\ Put(n, p, "none")
  /\ UNCHANGED <<realm, call, todo, made, back, other, holds>>
(* `retire` waits for no list: it removes all that it finds. *)
Retire == realm[1] = "open" /\ realm' = [realm EXCEPT ![1] = "retiring"] /\ UNCHANGED <<in, call, todo, made, back, other, holds>>
Empties(p) == realm[1] = "retiring" /\ in[1][p] \in {"starting", "active", "failed"} /\ Put(1, p, "stops") /\ UNCHANGED <<realm, call, todo, made, back, other, holds>>
Retired == realm[1] = "retiring" /\ (\A p \in Plugins : in[1][p] = "none") /\ realm' = [realm EXCEPT ![1] = "gone"] /\ UNCHANGED <<in, call, todo, made, back, other, holds>>
OpenNext == realm[1] = "gone" /\ realm[2] = "none" /\ realm' = [realm EXCEPT ![2] = "open"] /\ UNCHANGED <<in, call, todo, made, back, other, holds>>
InNext(p) ==
  /\ realm[2] = "open"
  /\ \/ in[2][p] = "none" /\ Put(2, p, "starting") /\ UNCHANGED holds
     \/ in[2][p] = "active" /\ holds = "none" /\ other = "queued" /\ holds' = p /\ UNCHANGED in
     \/ in[2][p] = "active" /\ Put(2, p, "stops") /\ UNCHANGED holds
  /\ UNCHANGED <<realm, call, todo, made, back, other>>

ListStep == Begin \/ Install \/ Changed \/ Rest \/ TakeBack \/ LookBack
Next == ListStep \/ Turn \/ Retire \/ Retired \/ OpenNext \/ \E p \in Plugins : Empties(p) \/ InNext(p) \/ \E n \in {1, 2} : Settles(n, p)
(* What the list has begun in its own realm ends. Nothing of the next one has to: a build there may take as long as it likes. *)
Spec == Init /\ [][Next]_vars /\ WF_vars(ListStep) /\ WF_vars(Turn) /\ \A p \in Plugins : WF_vars(Settles(1, p))

(* The list does nothing to the next realm of its name (BEH-BR-147, 153, 335). *)
OwnRealmOnly == [][ListStep => in'[2] = in[2]]_vars
(* A realm that is not open gets nothing more from it. *)
NothingNew == [][\A p \in Plugins : realm[1] # "open" /\ in[1][p] = "none" => in'[1][p] = "none"]_vars
(* It ends whatever the next realm does (BEH-BR-322). *)
CallEnds == <>(call \in Over)
(* "rolled back" is told once all that it had brought is at rest. *)
ToldAtRest == [][call \notin Over /\ call' \in {"applied", "rolled back"} => Quiet(1)]_vars
(* Nobody is refused for what they hold in the next realm (BEH-BR-156). *)
NotForTheNext == other # "refused"
=============================================================================
