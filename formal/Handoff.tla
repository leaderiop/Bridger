------------------------------ MODULE Handoff ------------------------------
(***************************************************************************)
(* The state that one run of a plugin hands to the next, while calls       *)
(* replace the plugin, start it anew or turn it off, with or without its    *)
(* state, what it requires comes and goes, builds and steps fail, and the  *)
(* host closes.                                                            *)
(* `Swept` is part of every change of the host: it lets a value go that    *)
(* can reach no import any more, and puts that on record.                  *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Handoff.ts: makeHandoffs
   Operations.ts: startingCold
   Ending.ts: passesOn, mayStillTake, verdictOnBuild, verdictOnImport
   Stops.ts: stopOnce, handOn, stop
   Builds.ts: buildOnce, importInto, publishBuilt, clearFailed, activate
   Legality.ts: verdictOn *)
EXTENDS Naturals
CONSTANTS
  MaxRuns, MaxCalls,
  Speaks,      \* the definitions that declare a handoff; 1 is the one that runs first
  Also,        \* those of them that hand their state on for a "restart" too
  Defs, Mutant, None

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
  calls
vars == <<host, phase, def, run, op, next, cold, given, barred, there, held, attempts, outcomes, imports, into, calls>>

Init ==
  /\ host = "open" /\ phase = "active" /\ def = 1 /\ run = 1 /\ op = None /\ next = 1 /\ cold = FALSE /\ given = FALSE /\ barred = {} /\ there = TRUE
  /\ held = None /\ attempts = 0 /\ outcomes = 0 /\ imports = [n \in 1..MaxRuns |-> 0] /\ into = None /\ calls = 0

(* `passesOn`: whether the run that stops hands its state to the one that follows. *)
PassesOn(h, d, o, n) == h = "open" /\ d \in Speaks /\ ((o = "replace" /\ n \in Speaks) \/ (o = "restart" /\ d \in Also))
(* `mayStillTake`: the value waits for one thing, the next build of this definition that is published. *)
May(from, h, p, d, r, o, n) ==
  \/ p = "importing" /\ Mutant # "two-owners"    \* the step that imports it says how that went, also as the host closes
  \/ /\ h = "open"
     /\ CASE p = "closing"    -> from = r /\ PassesOn(h, d, o, n)
          [] p = "queued"     -> TRUE
          [] p = "building"   -> o = None \/ (o = "restart" /\ Mutant # "forgets")
          [] p \in {"clearing", "discarding"} -> o = "restart"
          [] p = "waiting"    -> Mutant = "patient"
          [] OTHER            -> FALSE
(* The last step of every change, once all else of it is decided. `v` is what is held, `told` the outcomes that the change itself puts on record. *)
Swept(v, told) ==
  LET lets == v # None /\ ~May(v, host', phase', def', run', op', next')
  IN /\ held' = IF lets THEN None ELSE v
     /\ outcomes' = outcomes + told + (IF lets /\ Mutant # "silent" THEN 1 ELSE 0)
Warm == UNCHANGED <<cold, given, barred>>
Same == Swept(held, 0) /\ Warm /\ UNCHANGED <<attempts, imports, into>>

(* Where the plugin goes when nothing of it runs. *)
Lands == phase' = IF there THEN "queued" ELSE "waiting"
CarriesOut ==
  /\ op' = None /\ UNCHANGED next
  /\ \/ op = "replace" /\ def' = next /\ Lands
     \/ op = "restart" /\ UNCHANGED def /\ Lands
     \/ op = "off" /\ UNCHANGED def /\ phase' = "off"
     \/ op = None /\ UNCHANGED def /\ phase' = "waiting"

(* ---- calls ---- *)
Overtakes(o) == op = None \/ (op = "replace" /\ o \in {"replace", "off"}) \/ (op = "restart" /\ o # "restart")
\* A call joins one of the same kind only when both say the same of the state: it then changes nothing. Else it is refused.
Begins(o, n) == op' = o /\ next' = (IF o = "replace" THEN n ELSE next)
Call(o, n, c) ==
  /\ host = "open" /\ calls < MaxCalls /\ calls' = calls + 1 /\ UNCHANGED <<host, run, there>>
  /\ \/ phase = "active" /\ Begins(o, n) /\ phase' = "draining" /\ UNCHANGED def
     \/ phase \in {"draining", "exporting", "closing", "discarding", "building", "clearing"} /\ Overtakes(o) /\ Begins(o, n) /\ UNCHANGED <<phase, def>>
     \* A call that comes now waits, and is decided by what the import has come to.
     \/ phase = "importing" /\ Mutant = "late-call" /\ Begins(o, n) /\ UNCHANGED <<phase, def>>
     \/ /\ phase \in {"queued", "waiting", "failed"} /\ UNCHANGED <<op, next>>
        /\ \/ o = "replace" /\ def' = n /\ Lands
           \/ o = "restart" /\ UNCHANGED def /\ Lands
           \/ o = "off" /\ UNCHANGED def /\ phase' = "off"
  /\ cold' = (IF op' = op /\ phase \in {"queued", "waiting", "failed"} THEN cold ELSE c)
  /\ UNCHANGED <<attempts, imports, into>>
  /\ IF c /\ (held # None \/ (phase = "exporting" /\ ~given))
     \* `giveUp`: nobody gets what is on its way, and that is the one record of it.
     THEN /\ barred' = barred \cup {IF phase = "exporting" THEN run ELSE held}
          /\ IF Mutant = "cold-later" THEN UNCHANGED given /\ Swept(held, 0)
             ELSE /\ given' = (phase = "exporting") /\ held' = None /\ outcomes' = outcomes + (IF Mutant = "quiet-cold" THEN 0 ELSE 1)
     ELSE /\ UNCHANGED <<given, barred>>
          \* A queued plugin that is replaced keeps its place, but the value was meant for the other definition.
          /\ IF phase = "queued" /\ o = "replace" /\ held # None THEN held' = None /\ outcomes' = outcomes + 1 ELSE Swept(held, 0)

(* ---- the stop ---- *)
Drained ==
  /\ phase = "draining"
  /\ LET due == PassesOn(host, def, op, next)
     IN /\ phase' = (IF due /\ (~cold \/ Mutant = "cold-exports") THEN "exporting" ELSE "closing")
        /\ attempts' = attempts + (IF due THEN 1 ELSE 0)
        /\ barred' = (IF due /\ cold THEN barred \cup {run} ELSE barred)
        /\ Swept(held, IF due /\ phase' = "closing" THEN 1 ELSE 0)
  /\ UNCHANGED <<host, def, run, op, next, cold, given, there, imports, into, calls>>
Exported(ok) ==
  /\ phase = "exporting" /\ phase' = "closing"
  /\ given' = FALSE /\ UNCHANGED <<host, def, run, op, next, cold, barred, there, attempts, imports, into, calls>>
  /\ IF given THEN Swept(None, 0) ELSE IF ok THEN Swept(run, 0) ELSE Swept(None, 1)
Closed ==
  /\ phase \in {"closing", "discarding"} /\ CarriesOut
  /\ UNCHANGED <<host, run, there, calls>> /\ Same

(* ---- the build ---- *)
Begin ==
  /\ host = "open" /\ phase = "queued" /\ run < MaxRuns /\ phase' = "building" /\ run' = run + 1
  /\ UNCHANGED <<host, def, op, next, there, calls>> /\ Same
Unwanted == host = "closing" \/ op # None \/ ~there
Built ==
  /\ phase = "building"
  /\ phase' = IF Unwanted /\ ~(Mutant = "stale-import" /\ held # None) THEN "discarding" ELSE IF held # None THEN "importing" ELSE "active"
  /\ UNCHANGED <<host, def, run, op, next, there, calls>> /\ Same
Fails ==
  /\ phase = "building" /\ phase' = "clearing"
  /\ UNCHANGED <<host, def, run, op, next, there, calls>> /\ Same
Cleared ==
  /\ phase = "clearing"
  /\ IF op = None THEN phase' = "failed" /\ UNCHANGED <<def, op, next>> ELSE CarriesOut
  /\ UNCHANGED <<host, run, there, calls>> /\ Same
(* `verdictOnImport`: nothing but the close of the host keeps a build from going up whose import has begun. What it requires may stop meanwhile; it then goes up, and stops with that. *)
Imported(how) ==
  /\ phase = "importing"
  \* None is in flight here: one that came before has the build discarded, and one that comes now waits.
  /\ LET discards == host = "closing" \/ op # None
     IN /\ phase' = IF discards THEN "discarding" ELSE IF how \in {"fails", "broke"} THEN "clearing" ELSE "active"
        /\ imports' = IF how \in {"ok", "broke"} THEN [imports EXCEPT ![held] = @ + 1] ELSE imports
        /\ into' = IF how \in {"ok", "broke"} /\ ~(how = "broke") THEN run ELSE into
  /\ held' = IF Mutant = "keeps" THEN held ELSE None
  /\ outcomes' = outcomes + 1
  /\ Warm /\ UNCHANGED <<host, def, run, op, next, there, attempts, calls>>

(* ---- around it ---- *)
Leaves ==
  /\ there /\ there' = FALSE
  \* What runs stops with it, and what is queued waits. What is being built ends first.
  /\ phase' = CASE phase = "active" -> "closing" [] phase = "queued" -> "waiting" [] OTHER -> phase
  /\ UNCHANGED <<host, def, run, op, next, calls>> /\ Same
Returns ==
  /\ ~there /\ there' = TRUE /\ phase' = IF phase = "waiting" /\ host = "open" THEN "queued" ELSE phase
  /\ UNCHANGED <<host, def, run, op, next, calls>> /\ Same
Close ==
  /\ host = "open" /\ host' = "closing"
  /\ phase' = CASE phase \in {"active", "draining"} -> "closing" [] phase \in {"queued", "waiting", "failed"} -> "off" [] OTHER -> phase
  /\ op' = IF phase \in {"building", "clearing", "importing", "exporting", "discarding", "closing", "draining"} THEN "off" ELSE op
  /\ UNCHANGED <<def, run, next, there, calls>> /\ Same

Steps == Drained \/ Exported(TRUE) \/ Exported(FALSE) \/ Closed \/ Begin \/ Built \/ Fails \/ Cleared \/ \E how \in {"ok", "cold", "fails", "broke"} : Imported(how)
Next ==
  \/ Steps \/ Leaves \/ Returns \/ Close
  \/ \E o \in {"replace", "restart", "off"}, n \in Defs, c \in BOOLEAN : (o # "replace" => n = 1) /\ (o = "off" => ~c) /\ Call(o, n, c)
Spec == Init /\ [][Next]_vars /\ WF_vars(Steps)

(* Every attempt has one outcome, and none is lost without a word. *)
OneOutcome == attempts = outcomes + (IF held # None THEN 1 ELSE 0) + (IF phase = "exporting" /\ ~given THEN 1 ELSE 0)
ImportedOnce == \A n \in 1..MaxRuns : imports[n] <= 1
(* A build that has the state goes up; only a host that closes discards it. *)
NotDiscarded == phase = "discarding" /\ host = "open" => into # run
OnlyOnTheWay == held # None => phase = "importing" \/ (host = "open" /\ phase \in {"closing", "discarding", "queued", "building", "clearing"})
(* What a call for a cold start has given up reaches nobody, whatever call comes after it. *)
ColdIsCold == \A n \in barred : imports[n] = 0
ColdExportsNothing == [][phase # "exporting" /\ phase' = "exporting" => ~cold]_vars
(* A `restart` that comes before the build is published keeps the state for the next one, unless it is to be cold. *)
RestartKeeps == [][(calls' # calls /\ op' = "restart" /\ ~cold' /\ held # None) => held' = held]_vars
LetGo == held # None ~> held = None \/ run = MaxRuns
=============================================================================
