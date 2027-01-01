------------------------------- MODULE Wanted -------------------------------
(***************************************************************************)
(* What a call wants of the plugins that it names: whom it waits for, how  *)
(* that ends, and who falls short (packages/core/src/Wanted.ts, on top of  *)
(* `rest` in Settling.ts). It begins where the changes of the call have    *)
(* been made: any plugin may be anywhere then. Others turn a plugin off,   *)
(* remove or restart it meanwhile, and the caller may hold one.            *)
(* A list with "fail" and one with "undo" are judged side by side in each  *)
(* state, so that it shows where they part.                                *)
(* Mutant leaves out one rule; "none" is what the code does. The last      *)
(* three are no other code: each takes away one of the differences that    *)
(* the behaviours give, and shows that it is one.                          *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Wanted.ts: isAwaited, isInPlace, notRunning, shortIn, awaitedOf, shortOf, makeWanting
   Reconcile.ts: toRun, toStand
   Observation.ts: withMembers *)
EXTENDS Naturals, FiniteSets
CONSTANTS Budget, Mutant

(* g is a group and m its member; z is lazy; a list names g and z. d needs g, and nobody names it. *)
Plugins == {"g", "m", "z", "d"}
Needs(r) == IF r \in {"m", "d"} THEN {"g"} ELSE {}
Users(q) == {r \in Plugins : q \in Needs(r)}
(* An install, a restart; `requireActive`, without and with `dependents`; a list. *)
Kinds == {"install", "restart", "require", "dependents", "fail", "undo"}
Changing == {"install", "restart", "fail", "undo"}
Named(k) == IF k = "undo" THEN {"g", "z"} ELSE {"g"}   \* what a list asks to run leaves out the lazy one

VARIABLES
  st,       \* plugin -> "active" | "dormant" | "off" | "refused" | "waiting" | "lacking" | "starting" | "stopping" | "parked" | "failed" | "gone"
            \* "waiting" for what it Needs; "lacking" something that nobody brings
  then,     \* what a stop is for
  kind, held,
  ran,      \* what the call remembers to have run before its changes (Aftermath.ts)
  call,     \* "waits" | "judges" (only a mutant is ever there) | "settled" | "deadlock" | "timeout"
  told, budget
vars == <<st, then, kind, held, ran, call, told, budget>>
fixed == <<kind, held, ran>>
Over == {"settled", "deadlock", "timeout"}

(* ---- Observation.ts ---- *)
RECURSIVE Unsettled(_)
Unsettled(r) == st[r] \in {"starting", "stopping"} \/ (st[r] = "waiting" /\ \A q \in Needs(r) : st[q] = "active" \/ Unsettled(q))
RECURSIVE HeldUp(_)
HeldUp(r) == \/ st[r] = "starting" /\ r \in held
             \/ st[r] = "stopping" /\ ({r} \cup Users(r)) \cap held # {}
             \/ st[r] = "waiting" /\ \E q \in Needs(r) : (r = "m" => st[q] # "active") /\ HeldUp(q)
             \/ r = "g" /\ st[r] = "active" /\ HeldUp("m")

(* ---- Wanted.ts ---- *)
There(S) == {r \in S : st[r] # "gone"}
WithMembers(S) == There(IF "g" \in There(S) THEN S \cup {"m"} ELSE S)
Dependents(S) == IF "g" \in There(S) THEN {r \in {"m", "d"} : st[r] \notin {"off", "dormant", "gone"}} ELSE {}
(* What it waits for. *)
Awaited(k) ==
  CASE k = "undo" -> WithMembers(Named(k))
    [] OTHER -> LET own == IF Mutant = "names-only" THEN There(Named(k)) ELSE WithMembers(Named(k)) IN
         IF k = "dependents" THEN IF Mutant = "unawaited-dependents" THEN own ELSE own \cup Dependents(Named(k))
         ELSE own \cup {r \in Dependents(Named(k)) \ {"m"} : k # "require" \/ Mutant = "held-dependents" \/ ~HeldUp(r)}
Runs(r) == st[r] = "active"
InPlace(r) == st[r] \in {"active", "dormant", "off"} \cup (IF Mutant = "refused-is-off" THEN {"refused"} ELSE {})
Short(k) ==
  LET S == Named(k) members == IF st["g"] = "gone" THEN {} ELSE There({"m"}) IN
  CASE k = "install" -> {r \in S \cup members : ~InPlace(r) /\ st[r] \notin {"waiting", "lacking"}}
    [] k = "restart" -> {r \in S \cup members : ~InPlace(r)}
    (* The caller passes over one that is gone. *)
    [] k = "undo" -> {r \in There(S) \cup members : ~InPlace(r)}
    [] OTHER -> LET down(r) == ~Runs(r) IN
         {r \in S : down(r)} \cup (IF Runs("g") THEN {r \in members : down(r) /\ st[r] # "off"} ELSE {})
         \cup (IF k = "dependents" \/ Mutant = "judges-all" THEN {r \in Dependents(S) : down(r)} ELSE {})
(* Aftermath.ts: what ran and is down. What lacks a thing that was taken away on purpose is in Aftermath.tla. *)
Broken == {r \in ran : st[r] \in {"waiting", "lacking", "starting", "stopping", "parked", "failed"}}
Answer(k) == Short(k) \cup (IF k \in Changing THEN Broken ELSE {})
Waits(k) == Awaited(k) \cup (IF k \in Changing THEN There(ran) ELSE {})
Moving(k) == {r \in Waits(k) : Unsettled(r)}
Stuck(k) == IF k \in Changing /\ Mutant # "stops-at-stuck" THEN Moving(k) # {} /\ \A r \in Moving(k) : HeldUp(r) ELSE \E r \in Moving(k) : HeldUp(r)

Starts == {"active", "failed", "refused", "off", "lacking", "waiting", "starting", "stopping", "parked"}
Init ==
  /\ st \in {s \in [Plugins -> Starts \cup {"dormant", "gone"}] :
       /\ s["g"] \notin {"dormant", "gone"} /\ s["m"] # "dormant" /\ s["d"] \notin {"dormant", "gone"} /\ s["z"] \in {"active", "dormant", "starting", "failed"}
       (* What needs g runs only with it, and its member is there only then. *)
       /\ s["g"] \notin {"active", "stopping", "parked"} => s["d"] \notin {"active", "starting", "stopping", "parked"} /\ s["m"] = "gone"
       /\ s["g"] \in {"stopping", "parked"} => {s["m"], s["d"]} \cap {"active", "starting"} = {} /\ (s["g"] = "stopping" => "parked" \notin {s["m"], s["d"]})
       /\ s["g"] = "active" => s["d"] # "waiting" /\ s["m"] # "waiting"}
  /\ then = [r \in Plugins |-> "waiting"]
  /\ kind \in Kinds /\ held \in {{}} \cup {{r} : r \in {"g", "m", "d"}} /\ ran \in {{}, {"m", "d"}} /\ (kind \notin Changing => ran = {})
  /\ call = "waits" /\ told = {} /\ budget = Budget

(* ---- the plugins ---- *)
Live(r) == st[r] \in {"active", "starting", "stopping"}
Stopped(q, t) == [r \in Plugins |-> IF r = q \/ r \in Users(q) THEN (IF Live(r) \/ st[r] = "parked" THEN "stopping" ELSE IF r = q THEN t ELSE st[r]) ELSE st[r]]
Goes(q, t) == st' = Stopped(q, t) /\ then' = [r \in Plugins |-> IF r = q THEN t ELSE IF r = "m" /\ q = "g" THEN "gone" ELSE then[r]]
Close(q) ==
  /\ st[q] = "stopping" /\ (\A r \in Users(q) : ~Live(r) /\ st[r] # "parked") /\ (q \notin held \/ call \in Over)
  /\ st' = [st EXCEPT ![q] = then[q], !["m"] = IF q = "g" THEN "gone" ELSE @] /\ then' = [then EXCEPT ![q] = "waiting"]
  /\ UNCHANGED <<call, told, budget>> /\ UNCHANGED fixed
Start(q) == st[q] = "waiting" /\ (\A r \in Needs(q) : st[r] = "active") /\ st' = [st EXCEPT ![q] = "starting"] /\ UNCHANGED <<then, call, told, budget>> /\ UNCHANGED fixed
Build(q) ==
  /\ st[q] = "starting" /\ (q \notin held \/ call \in Over)
  /\ \E end \in {"active", "failed"} : st' = [st EXCEPT ![q] = end, !["m"] = IF q = "g" /\ end = "active" /\ @ = "gone" THEN "starting" ELSE @]
  /\ UNCHANGED <<then, call, told, budget>> /\ UNCHANGED fixed
(* ---- everybody else ---- *)
Other(q) ==
  /\ budget > 0 /\ call \notin Over /\ st[q] \notin {"gone", "stopping"} /\ budget' = budget - 1
  /\ \E t \in {"off", "gone", "waiting"} : (q = "m" => t = "off") /\ Goes(q, t)
  /\ UNCHANGED <<call, told>> /\ UNCHANGED fixed
Sleeps == st["z"] = "active" /\ budget > 0 /\ st' = [st EXCEPT !["z"] = "dormant"] /\ budget' = budget - 1 /\ UNCHANGED <<then, call, told>> /\ UNCHANGED fixed

(* ---- the call ---- *)
(* The mutant looks one step later: somebody may do something before the caller does. *)
End ==
  /\ IF call = "judges" THEN call' = "settled" /\ told' = Answer(kind)
     ELSE /\ call = "waits" /\ (Moving(kind) = {} \/ (Stuck(kind) /\ Mutant # "waits-for-caller"))
          /\ IF Mutant = "late-look" THEN call' = "judges" /\ told' = told ELSE call' = (IF Moving(kind) = {} THEN "settled" ELSE "deadlock") /\ told' = Answer(kind)
  /\ UNCHANGED <<st, then, budget>> /\ UNCHANGED fixed
Expire == call = "waits" /\ Moving(kind) # {} /\ call' = "timeout" /\ told' = Answer(kind) /\ UNCHANGED <<st, then, budget>> /\ UNCHANGED fixed

Next == End \/ Expire \/ Sleeps \/ \E q \in Plugins : Close(q) \/ Start(q) \/ Build(q) \/ Other(q)
Spec == Init /\ [][Next]_vars /\ WF_vars(End) /\ \A q \in Plugins : WF_vars(Close(q)) /\ WF_vars(Start(q)) /\ WF_vars(Build(q))

(* Whom a call can fail for, said without the code. *)
Judges(k) == There(Named(k) \cup {"m"} \cup (IF k = "dependents" THEN {"d"} ELSE {}) \cup (IF k \in Changing THEN ran ELSE {}))
Ending(how) == call \notin Over /\ call' = how
(* The answer is about the very state in which the wait ended: nobody it can name moves then, or each that does waits for the caller (BEH-BR-040, 068, 157). *)
ToldAtRest == [][/\ (Ending("settled") => \A r \in Judges(kind) : ~Unsettled(r))
                 /\ (Ending("deadlock") /\ kind \in Changing => \A r \in Judges(kind) : Unsettled(r) => HeldUp(r))]_vars
(* Whoever is named is one that the call waited for, or is gone. *)
JudgedWasAwaited == \A k \in Kinds : \A r \in Answer(k) : r \in Waits(k) \/ st[r] = "gone"
(* A call that changes nothing is refused only for one that it asks for (BEH-BR-040). *)
OwnFault == [][Ending("deadlock") /\ kind = "require" => \E r \in There({"g", "m"}) : HeldUp(r)]_vars
(* Without `dependents` nobody hears of one that did not run before (BEH-BR-040, 157). *)
OthersAside == \A k \in Kinds \ {"dependents"} : "d" \in Answer(k) => k \in Changing /\ "d" \in ran
(* Over the same list "fail" and "undo" come to the same once all is at rest (BEH-BR-157, 322), but that "undo" also asks for a lazy one, and that only "fail" asks for one that others have turned off or removed. *)
AllAtRest == \A r \in Plugins : ~Unsettled(r)
LazyDown == st["z"] \notin {"active", "dormant", "gone"} /\ Mutant # "no-lazy"
TurnedOff == st["g"] = "off" /\ Mutant # "no-off"
Removed == st["g"] = "gone" /\ Mutant # "no-removed"
Agree == AllAtRest => /\ (Answer("undo") # {} /\ Answer("fail") = {} => LazyDown)
                      /\ (Answer("fail") # {} /\ Answer("undo") = {} => TurnedOff \/ Removed)
CallsEnd == call = "waits" ~> call \in Over
=============================================================================
