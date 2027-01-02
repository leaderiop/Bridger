------------------------------ MODULE Handoff ------------------------------
(***************************************************************************)
(* The state that one run of a plugin hands to the next, while calls       *)
(* replace the plugin, start it anew or turn it off, with or without its    *)
(* state, what it requires comes and goes, builds and steps fail, and the  *)
(* host closes. A `replace` may name what it brings back if the new        *)
(* definition does not stand: the state then waits for that too, until     *)
(* another run has gone up or the call has ended. A list with "undo" does  *)
(* the same by a `replace` of its own.                                     *)
(* `Swept` is part of every change of the host: it lets a value go that    *)
(* can reach no import any more, and puts that on record.                  *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Handoff.ts: makeHandoffs
   Operations.ts: startingCold, changeFor, endWayBack, guard
   Ending.ts: passesOn, mayStillTake, verdictOnBuild, verdictOnImport
   Stops.ts: stopOnce, handOn, stop
   Reconcile.ts: applyWhole
   Builds.ts: buildOnce, importInto, publishBuilt, clearFailed, activate
   Legality.ts: verdictOn *)
EXTENDS Naturals
CONSTANTS
  MaxRuns, MaxCalls,
  Speaks,      \* the definitions that declare a handoff; 1 is the one that runs first
  Also,        \* those of them that hand their state on for a "restart" too
  Defs,
  Backs,       \* what a "replace" can name as its way back; None for no way back
  Mutant, None

VARIABLES
  host,      \* "open" | "closing"
  phase,     \* "active" | "draining" | "exporting" | "closing" | "discarding" | "queued" | "building" | "importing" | "clearing" | "waiting" | "failed" | "off"
  def,       \* the definition that is in place
  run,       \* the number of the latest run
  op,        \* the operation in flight: None | "replace" | "restart" | "off"
  next,      \* the definition that a "replace" brings
  cold,      \* the operation in flight is to start the plugin without its state
  given,     \* a call has given up the state that the run still exports
  barred,    \* the runs whose state such a call has given up: nobody may get it
  there,     \* what the plugin requires is there
  held,      \* the run whose state is held, or None
  attempts,  \* exports that have begun, and those that a call for a cold start has left out
  outcomes,  \* records of how a handoff went
  imports,   \* run -> how often its state was imported
  into,      \* the run that has imported last
  calls,
  coming,    \* the way back of the "replace" in flight, or None
  back,      \* the way back of the call that has put `def` in place, for as long as that call goes on, or None
  lastUp,    \* the latest run that has gone up
  owed       \* the run whose state the way back is to have, or None: for `ComesBack` alone
vars == <<host, phase, def, run, op, next, cold, given, barred, there, held, attempts, outcomes, imports, into, calls, coming, back, lastUp, owed>>

Init ==
  /\ host = "open" /\ phase = "active" /\ def = 1 /\ run = 1 /\ op = None /\ next = 1 /\ cold = FALSE /\ given = FALSE /\ barred = {} /\ there = TRUE
  /\ held = None /\ attempts = 0 /\ outcomes = 0 /\ imports = [n \in 1..MaxRuns |-> 0] /\ into = None /\ calls = 0
  /\ coming = None /\ back = None /\ lastUp = 1 /\ owed = None

(* `passesOn`: whether the run that stops hands its state to one that follows: the new definition, or the one that comes back for it. *)
PassesOn(h, d, o, n, b) == h = "open" /\ d \in Speaks /\ ((o = "replace" /\ (n \in Speaks \/ (b \in Speaks /\ Mutant # "new-alone"))) \/ (o = "restart" /\ d \in Also))
(* `mayStillTake`: the value waits for the next build that goes up, of this definition or of the one that the call may still bring back. *)
May(from, h, p, d, r, o, n, c, b) ==
  LET comesBack == b \in Speaks
      reads == comesBack \/ d \in Speaks
  IN
  \/ p = "importing" /\ Mutant # "two-owners"    \* the step that imports it says how that went, also as the host closes
  \/ /\ h = "open"
     /\ CASE p = "closing"    -> from = r /\ PassesOn(h, d, o, n, c)
          [] p = "queued"     -> reads
          [] p = "building"   -> reads /\ (o = None \/ (o = "restart" /\ Mutant # "forgets"))
          [] p \in {"clearing", "discarding"} -> IF o = None THEN comesBack ELSE reads /\ o = "restart"
          [] p = "waiting"    -> comesBack \/ Mutant = "patient"
          [] p = "failed"     -> comesBack
          [] OTHER            -> FALSE
(* The last step of every change, once all else of it is decided. `v` is what is held, `told` the outcomes that the change itself puts on record. *)
Swept(v, told) ==
  LET lets == v # None /\ ~May(v, host', phase', def', run', op', next', coming', back')
  IN /\ held' = IF lets THEN None ELSE v
     /\ outcomes' = outcomes + told + (IF lets /\ Mutant # "silent" THEN 1 ELSE 0)
Warm == UNCHANGED <<cold, given, barred>>
Same == Swept(held, 0) /\ Warm /\ UNCHANGED <<attempts, imports, into, lastUp, owed>>
AsBefore == UNCHANGED <<coming, back>>

(* Where the plugin goes when nothing of it runs. The second definition may need something more, which is not there. *)
Lands(d) == phase' \in (IF ~there THEN {"waiting"} ELSE IF d = 2 /\ Backs # {None} THEN {"queued", "waiting"} ELSE {"queued"})
CarriesOut ==
  /\ op' = None /\ coming' = None /\ UNCHANGED next
  /\ \/ op = "replace" /\ def' = next /\ back' = coming /\ Lands(next)
     \/ op = "restart" /\ UNCHANGED <<def, back>> /\ Lands(def)
     \/ op = "off" /\ UNCHANGED <<def, back>> /\ phase' = "off"
     \/ op = None /\ UNCHANGED <<def, back>> /\ phase' = "waiting"

(* ---- calls ---- *)
Overtakes(o) == op = None \/ (op = "replace" /\ o \in {"replace", "off"}) \/ (op = "restart" /\ o # "restart")
\* A call joins one of the same kind only when both say the same of the state: it then changes nothing. Else it is refused.
Resting == {"queued", "waiting", "failed"}
Begins(o, n, b) == op' = o /\ next' = (IF o = "replace" THEN n ELSE next) /\ coming' = b /\ UNCHANGED <<def, back>>
Call(o, n, c, b) ==
  /\ host = "open" /\ calls < MaxCalls /\ calls' = calls + 1 /\ UNCHANGED <<host, run, there, lastUp>>
  /\ \/ phase = "active" /\ Begins(o, n, b) /\ phase' = "draining"
     \/ phase \in {"draining", "exporting", "closing", "discarding", "building", "clearing"} /\ Overtakes(o) /\ Begins(o, n, b) /\ UNCHANGED phase
     \* A call that comes now waits, and is decided by what the import has come to.
     \/ phase = "importing" /\ Mutant = "late-call" /\ Begins(o, n, b) /\ UNCHANGED phase
     \/ /\ phase \in Resting /\ UNCHANGED <<op, next, coming>>
        /\ \/ o = "replace" /\ def' = n /\ back' = b /\ Lands(n)
           \/ o = "restart" /\ UNCHANGED <<def, back>> /\ Lands(def)
           \/ o = "off" /\ UNCHANGED <<def, back>> /\ phase' = "off"
  /\ cold' = (IF op' = op /\ phase \in Resting THEN cold ELSE c)
  /\ owed' = (IF o = "restart" /\ ~c THEN owed ELSE None)
  /\ UNCHANGED <<attempts, imports, into>>
  /\ IF c /\ (held # None \/ (phase = "exporting" /\ ~given))
     \* `giveUp`: nobody gets what is on its way, and that is the one record of it.
     THEN /\ barred' = barred \cup {IF phase = "exporting" THEN run ELSE held}
          /\ IF Mutant = "cold-later" THEN UNCHANGED given /\ Swept(held, 0)
             ELSE /\ given' = (phase = "exporting") /\ held' = None /\ outcomes' = outcomes + (IF Mutant = "quiet-cold" THEN 0 ELSE 1)
     ELSE /\ UNCHANGED <<given, barred>>
          \* `redefines`: one that is replaced where nothing of it runs keeps its place, but the value was meant for the other definition, or for the one that the call before would have brought back.
          /\ IF phase \in Resting /\ o = "replace" /\ held # None /\ n # back THEN held' = None /\ outcomes' = outcomes + 1 ELSE Swept(held, 0)

(* ---- the stop ---- *)
Drained ==
  /\ phase = "draining"
  /\ LET due == PassesOn(host, def, op, next, coming)
     IN /\ phase' = (IF due /\ (~cold \/ Mutant = "cold-exports") THEN "exporting" ELSE "closing")
        /\ attempts' = attempts + (IF due THEN 1 ELSE 0)
        /\ barred' = (IF due /\ cold THEN barred \cup {run} ELSE barred)
        /\ Swept(held, IF due /\ phase' = "closing" THEN 1 ELSE 0)
  /\ AsBefore /\ UNCHANGED <<host, def, run, op, next, cold, given, there, imports, into, calls, lastUp, owed>>
Exported(ok) ==
  /\ phase = "exporting" /\ phase' = "closing"
  /\ given' = FALSE /\ AsBefore /\ UNCHANGED <<host, def, run, op, next, cold, barred, there, attempts, imports, into, calls, lastUp>>
  /\ owed' = (IF ok /\ ~given /\ op = "replace" /\ coming \in Speaks THEN run ELSE None)
  /\ IF given THEN Swept(None, 0) ELSE IF ok THEN Swept(run, 0) ELSE Swept(None, 1)
Closed ==
  /\ phase \in {"closing", "discarding"} /\ CarriesOut
  /\ UNCHANGED <<host, run, there, calls>> /\ Same

(* ---- the build ---- *)
Begin ==
  /\ host = "open" /\ phase = "queued" /\ run < MaxRuns /\ phase' = "building" /\ run' = run + 1 /\ AsBefore
  /\ UNCHANGED <<host, def, op, next, there, calls>> /\ Same
Unwanted == host = "closing" \/ op # None \/ ~there
Built ==
  /\ phase = "building"
  \* A definition without a handoff goes up without the value, and ends the wait for the way back.
  /\ phase' = IF Unwanted /\ ~(Mutant = "stale-import" /\ held # None) THEN "discarding" ELSE IF held # None /\ def \in Speaks THEN "importing" ELSE "active"
  /\ lastUp' = (IF phase' = "active" THEN run ELSE lastUp) /\ owed' = (IF phase' = "active" THEN None ELSE owed)
  /\ AsBefore /\ UNCHANGED <<host, def, run, op, next, there, calls, attempts, imports, into>> /\ Warm /\ Swept(held, 0)
Fails ==
  /\ phase = "building" /\ phase' = "clearing" /\ AsBefore
  /\ UNCHANGED <<host, def, run, op, next, there, calls>> /\ Same
Cleared ==
  /\ phase = "clearing"
  /\ IF op = None THEN phase' = "failed" /\ UNCHANGED <<def, op, next, coming, back>> ELSE CarriesOut
  /\ UNCHANGED <<host, run, there, calls>> /\ Same
(* `verdictOnImport`: nothing but the close of the host keeps a build from going up whose import has begun. What it requires may stop meanwhile; it then goes up, and stops with that. *)
Imported(how) ==
  /\ phase = "importing"
  \* None is in flight here: one that came before has the build discarded, and one that comes now waits.
  /\ LET discards == host = "closing" \/ op # None
         ups == ~discards /\ how \in {"ok", "cold"}
         \* `giveBack`: the value waits again, for the definition that the call brings back. That is another attempt, with an outcome of its own.
         returns == ~discards /\ ~ups /\ back \in Speaks
     IN /\ phase' = IF discards THEN "discarding" ELSE IF ups THEN "active" ELSE "clearing"
        \* One that did not go up is gone, with all that its import has done.
        /\ imports' = IF how = "ok" /\ (ups \/ discards) THEN [imports EXCEPT ![held] = @ + 1] ELSE imports
        /\ into' = IF how = "ok" THEN run ELSE into
        /\ lastUp' = (IF ups THEN run ELSE lastUp) /\ owed' = (IF ups THEN None ELSE owed)
        /\ held' = IF Mutant = "keeps" \/ returns \/ (Mutant = "beside" /\ back \in Speaks) THEN held ELSE None
        /\ attempts' = attempts + (IF returns \/ (Mutant = "beside" /\ back \in Speaks) THEN 1 ELSE 0)
  /\ outcomes' = outcomes + 1
  /\ Warm /\ AsBefore /\ UNCHANGED <<host, def, run, op, next, there, calls>>

(* ---- the rest of the call that named a way back ---- *)
(* Nothing of the new definition runs: the other one takes its place at once. *)
ComesDown ==
  /\ host = "open" /\ back # None /\ op = None /\ phase \in {"failed", "waiting"}
  /\ def' = back /\ back' = None /\ Lands(back)
  /\ UNCHANGED <<host, run, op, next, coming, there, calls, attempts, imports, into, lastUp>> /\ owed' = None /\ Warm /\ Swept(held, 0)
(* It is up, and another plugin cannot run with it, or the rest of the list fails: a "replace" like any other. What the new run has goes along, if the old definition reads that. *)
ComesUp ==
  /\ host = "open" /\ back # None /\ op = None /\ phase = "active"
  /\ op' = "replace" /\ next' = back /\ coming' = None /\ back' = None /\ cold' = FALSE /\ phase' = "draining"
  /\ UNCHANGED <<host, def, run, there, calls, given, barred, attempts, imports, into, lastUp>> /\ owed' = None /\ Swept(held, 0)
(* `endWayBack`: the new definition stands, a gate refuses the way back, or another call was there first. *)
CallEnds ==
  /\ back # None /\ back' = None /\ owed' = None
  /\ UNCHANGED <<host, phase, def, run, op, next, coming, there, calls, attempts, imports, into, lastUp>> /\ Warm
  /\ IF Mutant = "unswept" THEN UNCHANGED <<held, outcomes>> ELSE Swept(held, 0)

(* ---- around it ---- *)
Leaves ==
  /\ there /\ there' = FALSE
  \* What runs stops with it, and what is queued waits. What is being built ends first.
  /\ phase' = CASE phase = "active" -> "closing" [] phase = "queued" -> "waiting" [] OTHER -> phase
  /\ AsBefore /\ UNCHANGED <<host, def, run, op, next, calls>> /\ Same
Returns ==
  /\ (~there \/ (phase = "waiting" /\ Backs # {None})) /\ there' = TRUE /\ phase' = IF phase = "waiting" /\ host = "open" THEN "queued" ELSE phase
  /\ AsBefore /\ UNCHANGED <<host, def, run, op, next, calls>> /\ Same
Close ==
  /\ host = "open" /\ host' = "closing"
  /\ phase' = CASE phase \in {"active", "draining"} -> "closing" [] phase \in Resting -> "off" [] OTHER -> phase
  /\ op' = IF phase \in {"building", "clearing", "importing", "exporting", "discarding", "closing", "draining"} THEN "off" ELSE op
  /\ AsBefore /\ UNCHANGED <<def, run, next, there, calls>> /\ Same

Steps == Drained \/ Exported(TRUE) \/ Exported(FALSE) \/ Closed \/ Begin \/ Built \/ Fails \/ Cleared \/ \E how \in {"ok", "cold", "fails", "broke"} : Imported(how)
Ends == ComesDown \/ ComesUp \/ CallEnds
Next ==
  \/ Steps \/ Ends \/ Leaves \/ Returns \/ Close
  \/ \E o \in {"replace", "restart", "off"}, n \in Defs, c \in BOOLEAN, b \in Backs : (o # "replace" => n = 1 /\ b = None) /\ (o = "off" => ~c) /\ Call(o, n, c, b)
Spec == Init /\ [][Next]_vars /\ WF_vars(Steps) /\ WF_vars(Ends)

(* Every attempt has one outcome, and none is lost without a word. A value that an import has refused, and that waits again, is another attempt. *)
OneOutcome == attempts = outcomes + (IF held # None THEN 1 ELSE 0) + (IF phase = "exporting" /\ ~given THEN 1 ELSE 0)
(* Each state gets to one run at most that goes up. *)
ImportedOnce == \A n \in 1..MaxRuns : imports[n] <= 1
(* A build that has the state goes up; only a host that closes discards it. *)
NotDiscarded == phase = "discarding" /\ host = "open" => into # run
OnlyOnTheWay == held # None => phase = "importing" \/ (host = "open" /\ phase \in {"failed", "waiting"} /\ back # None) \/ (host = "open" /\ phase \in {"closing", "discarding", "queued", "building", "clearing"})
(* What a call for a cold start has given up reaches nobody, whatever call comes after it. *)
ColdIsCold == \A n \in barred : imports[n] = 0
ColdExportsNothing == [][phase # "exporting" /\ phase' = "exporting" => ~cold]_vars
(* A `restart` that comes before the build is published keeps the state for the next one, unless it is to be cold. *)
RestartKeeps == [][(calls' # calls /\ op' = "restart" /\ ~cold' /\ held # None) => held' = held]_vars
(* What a run gets is what the one before had that served last: nobody has used the plugin since. *)
Newest == [][\A n \in 1..MaxRuns : imports'[n] # imports[n] => n = lastUp]_vars
(* The definition that comes back before anything else has gone up has the state of the run that it follows. *)
ComesBack == [][ComesDown /\ owed # None /\ phase' = "queued" => held' = owed]_vars
LetGo == held # None ~> held = None \/ run = MaxRuns
=============================================================================
