----------------------------- MODULE Aftermath -----------------------------
(***************************************************************************)
(* What one call, or one list, breaks among the plugins that need what it  *)
(* changes: what ran is remembered when each change is decided, the call   *)
(* waits for that to come to rest, tells who is down because of it, and,   *)
(* applied as a whole, takes it all back and starts again what has failed  *)
(* meanwhile (packages/core/src/Aftermath.ts: changeOf, brokenBy, rest;    *)
(* Operations.ts: guard, revive; Reconcile.ts: carryOut, applyWhole,       *)
(* giveUp, takeBack; Observation.ts: isUnsettled, isComingBack;            *)
(* Reentrancy.ts: holdsUp).                                                *)
(* A plugin has version 1, and 2 once it is replaced. A fussy one starts   *)
(* only beside providers of its own version.                               *)
(* Mutant leaves out one rule; "none" is what the code does. "names-apart",*)
(* "unseen-install", "early-revival", "any-stop-returns" and "late-look"  *)
(* are what it did before. Whom a call waits for is in Wanted.tla.         *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Aftermath.ts: changeOf, isDown, brokenBy, makeAftermaths
   Operations.ts: guard, revive
   Reconcile.ts: carryOut, applyWhole
   Observation.ts: isUnsettled, isComingBack
   Reentrancy.ts: callerHolding *)
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS
  Plugins,
  Needs,       \* plugin -> those that provide what it requires
  Plans,       \* what a call can be about: sequences of <<plugin, "replace" | "remove" | "disable" | "install">>
  Holds,       \* what the caller may hold until its call has ended; nothing that the plans stop
  Budget,      \* how often others do something, or a plugin breaks by itself
  Mutant, None

(* The plugins of the configurations: v uses u, and u uses x; beside x there is p, for u alone, and w uses x as well. *)
ChainNeeds == [q \in {"x", "u", "v"} |-> CASE q = "x" -> {} [] q = "u" -> {"x"} [] q = "v" -> {"u"}]
ChainPlans == {<<<<"x", "replace">>>>, <<<<"x", "remove">>>>, <<<<"x", "disable">>>>, <<<<"x", "install">>>>, <<<<"x", "replace">>, <<"u", "replace">>>>, <<<<"u", "disable">>, <<"x", "replace">>>>}
HeldNeeds == [q \in {"x", "p", "u", "w"} |-> CASE q \in {"x", "p"} -> {} [] q = "u" -> {"x", "p"} [] q = "w" -> {"x"}]
HeldPlans == {<<<<"x", "replace">>>>, <<<<"x", "remove">>>>}

VARIABLES
  st,        \* plugin -> "active" | "starting" | "waiting" | "stopping" | "failed" | "disabled" | "gone"
  then,      \* plugin -> what its stop is for: "again" | "new" (another version) | "gone" | "disabled"
  ver,       \* plugin -> 1 | 2
  fussy,     \* those that start only beside providers of their own version
  call,      \* "idle" | "asked" | "decides" | "changes" | "rests" | "undoes" | "takes back" | "rests again" | "revived" | "looks late" (a mutant alone) | the outcome: "applied" | "told" | "rolled back" | "partial"
  whole,     \* whether all is to be taken back when it does not work out ("undo", `rollback`)
  held,      \* what the caller holds until then
  todo,      \* the changes to come, or those to take back
  made,      \* the changes that were made, in their order
  ran,       \* what the call remembers to have run with what it changes
  off,       \* what it has taken away on purpose
  named,     \* those of its own list from which it only wants that they are there, as of a lazy one
  told,      \* those that it says are down
  again,     \* those that it starts again after the undo, as far as they are known before; None: to be asked then
  left,      \* those that it says it could not put back
  was,       \* seen from outside: what was active, and needed a plugin, when a change of that was decided
  up,        \* seen from outside: what ran then, or still changed by itself
  touched,   \* those that others have changed, with what needs them, or that broke by themselves
  budget
plugins == <<st, then, ver, fussy>>
outside == <<touched, budget>>
memory == <<ran, off, was, up>>
vars == <<st, then, ver, fussy, call, whole, held, todo, made, ran, off, named, told, again, left, was, up, touched, budget>>

Over == {"applied", "told", "rolled back", "partial"}
Live == {"active", "starting", "stopping"}
Users(q) == {r \in Plugins : q \in Needs[r]}
RECURSIVE Above(_)
Above(q) == Users(q) \cup UNION {Above(r) : r \in Users(q)}

(* ---- Observation.ts ---- *)
RECURSIVE Unsettled(_, _)
Unsettled(s, r) == \/ s[r] \in {"starting", "stopping"}
                   \/ s[r] = "waiting" /\ \A q \in Needs[r] : s[q] = "active" \/ Unsettled(s, q)
RECURSIVE HeldUp(_, _)
HeldUp(s, r) == \/ s[r] = "stopping" /\ ({r} \cup Above(r)) \cap held # {}
                \/ s[r] = "waiting" /\ \E q \in Needs[r] : HeldUp(s, q)
RECURSIVE ComingBack(_, _, _)
ComingBack(s, t, r) == \/ s[r] = "starting"
                       \/ s[r] = "waiting" /\ Unsettled(s, r) /\ (Mutant = "any-stop-returns" \/ \A q \in Needs[r] : s[q] = "active" \/ ComingBack(s, t, q))
                       \/ s[r] = "stopping" /\ t[r] \in {"again", "new"} /\ \A q \in Needs[r] : s[q] = "active" \/ ComingBack(s, t, q)

(* ---- Aftermath.ts ---- *)
RanWith(s, t, q) == {r \in Above(q) : s[r] = "active" \/ ComingBack(s, t, r)}
IsDown(r) == st[r] \in {"waiting", "starting", "stopping", "failed"}
RECURSIVE Without(_, _)
(* Each one that has lost something may be what another has lost. *)
Without(down, gone) ==
  LET lost == {r \in down : st[r] = "waiting" /\ \E q \in Needs[r] \cap gone : st[q] # "active"}
  IN IF lost = {} THEN down ELSE IF Mutant = "one-step-lost" THEN down \ lost ELSE Without(down \ lost, gone \cup lost)
Broken == Without({r \in ran : IsDown(r)}, off) \ (IF Mutant = "names-apart" THEN named ELSE {})
AtRest(S) == LET moving == {r \in S : Unsettled(st, r)} IN
  \/ \A r \in moving : HeldUp(st, r) /\ Mutant # "waits-for-caller"
  \/ Mutant = "stops-at-stuck" /\ \E r \in moving : HeldUp(st, r)

Init ==
  /\ st = [r \in Plugins |-> "active"] /\ then = [r \in Plugins |-> "again"] /\ ver = [r \in Plugins |-> 1] /\ fussy \in SUBSET {r \in Plugins : Needs[r] # {}}
  /\ call = "idle" /\ whole = FALSE /\ held = {} /\ todo = <<>> /\ made = <<>>
  /\ ran = {} /\ off = {} /\ named = {} /\ told = {} /\ again = None /\ left = {} /\ was = {} /\ up = {} /\ touched = {} /\ budget = Budget

(* ---- how plugins start and stop ---- *)
Runs(s, r) == s[r] \in {"active", "starting"}
(* `q` stops for `t`, with all that uses it. One that does not run changes at once. *)
Lands(t) == IF t \in {"gone", "disabled"} THEN t ELSE "waiting"
Stopped(q, t) == [r \in Plugins |-> IF r = q THEN (IF Runs(st, q) THEN "stopping" ELSE Lands(t)) ELSE IF r \in Above(q) /\ Runs(st, r) THEN "stopping" ELSE st[r]]
StopFor(q, t) ==
  /\ st' = Stopped(q, t)
  /\ then' = [r \in Plugins |-> IF r = q /\ Runs(st, q) THEN t ELSE IF r \in Above(q) /\ Runs(st, r) THEN "again" ELSE then[r]]
  /\ ver' = IF t = "new" /\ ~Runs(st, q) THEN [ver EXCEPT ![q] = 3 - @] ELSE ver
(* Whoever else holds it lets it go, or the drain has a limit. *)
Close(q) ==
  /\ st[q] = "stopping" /\ \A r \in Users(q) : st[r] \notin Live
  /\ q \notin held \/ call \in Over
  /\ st' = [st EXCEPT ![q] = Lands(then[q])] /\ then' = [then EXCEPT ![q] = "again"]
  /\ ver' = IF then[q] = "new" THEN [ver EXCEPT ![q] = 3 - @] ELSE ver
  /\ UNCHANGED <<fussy, call, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory /\ UNCHANGED outside
Start(q) ==
  /\ st[q] = "waiting" /\ (\A r \in Needs[q] : st[r] = "active") /\ st' = [st EXCEPT ![q] = "starting"]
  /\ UNCHANGED <<then, ver, fussy, call, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory /\ UNCHANGED outside
Works(q) == q \notin fussy \/ \A r \in Needs[q] \ {"p"} : ver[r] = ver[q]
Build(q) ==
  /\ st[q] = "starting" /\ st' = [st EXCEPT ![q] = IF Works(q) THEN "active" ELSE "failed"]
  /\ UNCHANGED <<then, ver, fussy, call, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory /\ UNCHANGED outside

(* ---- everybody else ---- *)
Meddle(q) == budget > 0 /\ call \notin Over /\ st[q] = "active" /\ budget' = budget - 1 /\ touched' = touched \cup {q} \cup Above(q)
Other(q, t) == /\ Meddle(q) /\ StopFor(q, t)
               /\ UNCHANGED <<fussy, call, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory
Break(q) ==
  /\ Meddle(q)
  /\ st' = [Stopped(q, "again") EXCEPT ![q] = "failed"] /\ then' = [r \in Plugins |-> IF r \in Above(q) /\ Runs(st, r) THEN "again" ELSE then[r]]
  /\ UNCHANGED <<ver, fussy, call, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory

(* ---- the call ---- *)
Ask ==
  /\ call = "idle" /\ call' = "asked"
  /\ \E plan \in Plans, b \in BOOLEAN, H \in SUBSET Holds, n \in SUBSET {r \in Plugins : Needs[r] # {}} :
       /\ todo' = plan /\ whole' = b /\ held' = H /\ named' = (IF Cardinality(n) <= 1 THEN n ELSE {})
       (* What it is to install is not there yet, and comes as version 2. *)
       /\ IF Head(plan)[2] = "install" THEN st' = [r \in Plugins |-> IF r = Head(plan)[1] THEN "gone" ELSE IF r \in Above(Head(plan)[1]) THEN "waiting" ELSE st[r]] /\ ver' = [ver EXCEPT ![Head(plan)[1]] = 2] /\ budget = Budget ELSE UNCHANGED <<st, ver>>
       /\ ran' = IF Mutant = "early-read" THEN UNION {RanWith(st', then, plan[i][1]) : i \in DOMAIN plan} ELSE {}
  /\ UNCHANGED <<then, fussy, made, off, told, again, left, was, up>> /\ UNCHANGED outside
Approved == call = "asked" /\ call' = "decides" /\ UNCHANGED <<st, then, ver, fussy, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory /\ UNCHANGED outside

Purpose(kind) == CASE kind = "replace" -> "new" [] kind = "remove" -> "gone" [] kind = "disable" -> "disabled"
IsThere(q) == st[q] \notin {"gone", "disabled"}
(* The change is decided and begun in one step. One whose plugin stops already waits for that. *)
Decide ==
  /\ call = "decides" /\ todo # <<>>
  /\ LET q == Head(todo)[1] kind == Head(todo)[2]
         s == IF kind = "install" THEN st' ELSE st
         seen == IF kind = "install" /\ Mutant = "unseen-install" THEN {} ELSE RanWith(s, then, q) IN
     /\ IF kind = "install" THEN st[q] = "gone" /\ st' = [st EXCEPT ![q] = "waiting"] /\ UNCHANGED <<then, ver>>
        ELSE IsThere(q) /\ st[q] # "stopping" /\ StopFor(q, Purpose(kind))
     /\ ran' = IF Mutant = "early-read" THEN ran ELSE ran \cup seen
     /\ off' = IF kind \in {"remove", "disable"} THEN off \cup {q} ELSE off
     /\ was' = was \cup {r \in Above(q) : s[r] = "active"}
     /\ up' = up \cup {r \in Above(q) : s[r] = "active" \/ Unsettled(s, r)}
  /\ call' = "changes"
  /\ UNCHANGED <<fussy, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED outside
Changed ==
  /\ call = "changes" /\ st[Head(todo)[1]] # "stopping"
  /\ call' = "decides" /\ made' = Append(made, Head(todo)) /\ todo' = Tail(todo)
  /\ UNCHANGED <<st, then, ver, fussy, whole, held, named, told, again, left>> /\ UNCHANGED memory /\ UNCHANGED outside
Failed == {r \in ran : st[r] = "failed"}
(* The one that is to change next is gone or off, or its change is refused, by a gate for instance. *)
ToGiveUp ==
  /\ again' = IF Mutant = "early-revival" THEN Failed \ {made[i][1] : i \in DOMAIN made} ELSE None
  /\ call' = "undoes"
Refused ==
  /\ call = "decides" /\ todo # <<>> /\ st[Head(todo)[1]] # "stopping"
  /\ IF whole THEN ToGiveUp /\ todo' = <<>> ELSE call' = call /\ again' = again /\ todo' = Tail(todo)
  /\ UNCHANGED <<st, then, ver, fussy, whole, held, made, named, told, left>> /\ UNCHANGED memory /\ UNCHANGED outside
AllMade == call = "decides" /\ todo = <<>> /\ call' = "rests" /\ UNCHANGED <<st, then, ver, fussy, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory /\ UNCHANGED outside

Mine == {made[i][1] : i \in DOMAIN made}
(* Those that it was to have running; what others have turned off or removed since is told apart. *)
Wanted == {made[i][1] : i \in {j \in DOMAIN made : made[j][2] \in {"replace", "install"}}} \ off
Tell ==
  /\ call = "rests" /\ AtRest(Mine \cup ran)
  /\ told' = Broken \cup {r \in Wanted : IsDown(r)}
  /\ IF told' = {} THEN call' = "applied" /\ again' = again ELSE IF whole THEN ToGiveUp ELSE call' = "told" /\ again' = again
  /\ UNCHANGED <<st, then, ver, fussy, whole, held, todo, made, named, left>> /\ UNCHANGED memory /\ UNCHANGED outside

(* Takes back the last change that is left, unless somebody else has changed that plugin since. *)
TakeBack ==
  /\ call = "undoes" /\ made # <<>>
  /\ LET q == made[Len(made)][1] kind == made[Len(made)][2]
         isAsLeft == CASE kind = "remove" -> st[q] = "gone" [] kind = "disable" -> st[q] = "disabled" [] OTHER -> IsThere(q) IN
     /\ st[q] # "stopping"
     /\ IF ~isAsLeft THEN left' = left \cup {q} /\ UNCHANGED <<st, then, ver>>
        ELSE /\ left' = left
             /\ CASE kind = "replace" -> StopFor(q, "new") [] kind = "install" -> StopFor(q, "gone")
                  [] OTHER -> st' = [st EXCEPT ![q] = "waiting"] /\ UNCHANGED <<then, ver>>
     /\ todo' = <<made[Len(made)]>> /\ made' = SubSeq(made, 1, Len(made) - 1)
  /\ call' = "takes back"
  /\ UNCHANGED <<fussy, whole, held, named, told, again>> /\ UNCHANGED memory /\ UNCHANGED outside
TakenBack ==
  /\ call = "takes back" /\ st[Head(todo)[1]] # "stopping" /\ call' = "undoes"
  /\ UNCHANGED <<st, then, ver, fussy, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory /\ UNCHANGED outside
AllBack == call = "undoes" /\ made = <<>> /\ call' = "rests again" /\ UNCHANGED <<st, then, ver, fussy, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory /\ UNCHANGED outside
(* Once all is at rest, it starts again what has failed, all in one step here, and waits for that. *)
Revive ==
  /\ call = "rests again" /\ AtRest(ran)
  /\ LET R == IF Mutant = "no-revival" THEN {} ELSE IF again # None THEN again \cap Failed ELSE Failed \ left
     IN st' = [r \in Plugins |-> IF r \in R THEN "waiting" ELSE st[r]]
  /\ call' = "revived"
  /\ UNCHANGED <<then, ver, fussy, whole, held, todo, made, named, told, again, left>> /\ UNCHANGED memory /\ UNCHANGED outside
(* What `revive` looks at is as it was when the wait ended. The mutant looks one step later: whoever else does something may get in between. *)
End ==
  /\ IF Mutant = "late-look" /\ call = "revived"
     THEN AtRest(ran) /\ call' = "looks late" /\ UNCHANGED left
     ELSE /\ call = "looks late" \/ (call = "revived" /\ AtRest(ran))
          /\ left' = left \cup (IF Mutant \in {"early-revival", "no-revival"} THEN (IF again = None THEN {} ELSE again) \cap Failed ELSE Failed)
          /\ call' = IF left' = {} THEN "rolled back" ELSE "partial"
  /\ UNCHANGED <<st, then, ver, fussy, whole, held, todo, made, named, told, again>> /\ UNCHANGED memory /\ UNCHANGED outside

Step == Approved \/ Decide \/ Changed \/ Refused \/ AllMade \/ Tell \/ TakeBack \/ TakenBack \/ AllBack \/ Revive \/ End
Next == Ask \/ Step \/ (\E q \in Plugins : Close(q) \/ Start(q) \/ Build(q) \/ Break(q) \/ \E t \in {"again", "gone", "disabled"} : Other(q, t))
Spec == Init /\ [][Next]_vars /\ WF_vars(Step) /\ \A q \in Plugins : WF_vars(Close(q)) /\ WF_vars(Start(q)) /\ WF_vars(Build(q))

(* Down because of what was taken away on purpose, however many are in between. *)
RECURSIVE MeantToWait(_)
MeantToWait(r) == st[r] = "waiting" /\ \E q \in Needs[r] : (q \in off /\ st[q] \in {"gone", "disabled"}) \/ MeantToWait(q)
Telling == call = "rests" /\ call' # "rests"
(* What ran at the decision, or came up only since that change, and does not run now is told (BEH-BR-049, 068, 157, 322). *)
NobodyMissed == [][Telling => \A r \in was : IsDown(r) /\ ~MeantToWait(r) => r \in told']_vars
(* An `install` also counts what comes up because of it (BEH-BR-068): that was waiting for nothing else. *)
InstallTells == [][Telling /\ made = <<<<"x", "install">>>> => \A r \in Users("x") : st[r] = "failed" => r \in told' \cup touched]_vars
(* Nobody is blamed that was down before each of the changes, was turned off or removed since, or lacks what was taken away on purpose. *)
NobodyBlamed == [][Telling => \A r \in told' \ Mine : r \in up /\ st[r] \notin {"gone", "disabled"} /\ ~MeantToWait(r)]_vars
(* Whatever is told stays so, but for what waits for the caller itself (BEH-BR-068). *)
ToldAtRest == [][Telling \/ (call \notin Over /\ call' \in {"rolled back", "partial"}) => \A r \in was \cup Mine : Unsettled(st, r) => HeldUp(st, r)]_vars
(* After "rolled back" whatever ran runs, unless others had their hands in it, or it waits for the caller (BEH-BR-049, 322). *)
UndoneRunsAgain == [][call = "revived" /\ call' = "rolled back" => \A r \in was \ touched : st[r] = "active" \/ HeldUp(st, r)]_vars
CallsEnd == call = "asked" ~> call \in Over
=============================================================================
