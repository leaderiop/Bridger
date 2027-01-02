---------------------------- MODULE HandoffBack ----------------------------
(***************************************************************************)
(* Handoff.tla with what follows a `replace` that names a `rollback`: the  *)
(* new version fails, waits for a service, or breaks somebody after it     *)
(* went up, and the call brings the other definition back. Meanwhile       *)
(* others call, what the plugin requires comes and goes, and the host      *)
(* closes. A list with "undo" does the same, later.                        *)
(***************************************************************************)
EXTENDS Naturals
CONSTANTS MaxRuns, MaxCalls, Speaks, Also, Defs, None,
  Keeps,   \* "main": dropped as the new version fails. "call": kept until the call ends. "unserved": kept while no other run has gone up
  Wrong    \* leaves out one guard: "none" | "again" | "any-call" | "forever" | "warm" | "new-alone"

VARIABLES
  host, phase, def, run, op, next, cold, given, barred, there, held, attempts, outcomes, calls,   \* as in Handoff.tla
  coming,  \* the definition that the replacement in flight is to fall back to, or None
  fall,    \* the same of the one that has been carried out, for as long as its call goes on
  spare,   \* only with "call": the state of the old version beside a new one that is up
  lastUp,  \* the latest run that went up
  owners,  \* run -> how many runs went up with its state
  owed     \* the run whose state the call in place should bring back, or None: for the properties alone
vars == <<host, phase, def, run, op, next, cold, given, barred, there, held, attempts, outcomes, calls, coming, fall, spare, lastUp, owners, owed>>

Init ==
  /\ host = "open" /\ phase = "active" /\ def = 1 /\ run = 1 /\ op = None /\ next = 1 /\ cold = FALSE /\ given = FALSE /\ barred = {} /\ there = TRUE
  /\ held = None /\ attempts = 0 /\ outcomes = 0 /\ calls = 0 /\ coming = None /\ fall = None /\ spare = None /\ lastUp = 1
  /\ owners = [n \in 1..MaxRuns |-> 0] /\ owed = None

(* The definition that a call falls back to would take it, also where the one that it brings has no handoff. *)
Takes(f) == Keeps # "main" /\ f \in Speaks
PassesOn(h, d, o, n, b) == h = "open" /\ d \in Speaks /\ ((o = "replace" /\ (n \in Speaks \/ (Takes(b) /\ Wrong # "new-alone"))) \/ (o = "restart" /\ d \in Also))
Back(o, f) == o = None /\ (Takes(f) \/ (Keeps # "main" /\ Wrong = "forever"))
May(from, h, p, d, r, o, n, b, f) ==
  \/ p = "importing"
  \/ /\ h = "open"
     /\ CASE p = "closing"    -> (from = r /\ PassesOn(h, d, o, n, b)) \/ (Keeps = "call" /\ from # r)
          [] p = "queued"     -> d \in Speaks \/ Takes(f)
          [] p = "building"   -> o \in {None, "restart"} /\ (d \in Speaks \/ Takes(f))
          [] p \in {"clearing", "discarding"} -> (o = "restart" /\ (d \in Speaks \/ Takes(f))) \/ Back(o, f)
          [] p \in {"failed", "waiting"} -> Back(o, f)
          [] OTHER            -> FALSE
(* The last step of every change, once all else is decided. `more`: attempts that begin with it, `told`: outcomes that it puts on record. *)
Swept(v, more, told) ==
  LET lets == v # None /\ ~May(v, host', phase', def', run', op', next', coming', fall')
  IN /\ held' = IF lets THEN None ELSE v
     /\ attempts' = attempts + more
     /\ outcomes' = outcomes + told + (IF lets THEN 1 ELSE 0)
Warm == UNCHANGED <<cold, given, barred>>
Ups == UNCHANGED <<lastUp, owners>>

(* The second definition may need something more, which may not be there. *)
Lands(d) == phase' \in (IF ~there THEN {"waiting"} ELSE IF d = 2 THEN {"queued", "waiting"} ELSE {"queued"})
CarriesOut ==
  /\ op' = None /\ coming' = None /\ UNCHANGED next
  /\ \/ op = "replace" /\ def' = next /\ fall' = coming /\ Lands(next)
     \/ op = "restart" /\ UNCHANGED <<def, fall>> /\ Lands(def)
     \/ op = "off" /\ UNCHANGED def /\ fall' = None /\ phase' = "off"
     \/ op = None /\ UNCHANGED <<def, fall>> /\ phase' = "waiting"

(* ---- calls; `b` is the rollback that a "replace" names ---- *)
Overtakes(o) == op = None \/ (op = "replace" /\ o \in {"replace", "off"}) \/ (op = "restart" /\ o # "restart")
Resting == {"queued", "waiting", "failed"}
Call(o, n, c, b) ==
  /\ host = "open" /\ calls < MaxCalls /\ calls' = calls + 1 /\ UNCHANGED <<host, run, there, spare>> /\ Ups
  /\ \/ phase = "active" /\ op' = o /\ next' = (IF o = "replace" THEN n ELSE next) /\ coming' = b /\ phase' = "draining" /\ UNCHANGED <<def, fall>>
     \/ /\ phase \in {"draining", "exporting", "closing", "discarding", "building", "clearing"} /\ Overtakes(o)
        /\ op' = o /\ next' = (IF o = "replace" THEN n ELSE next) /\ coming' = b /\ UNCHANGED <<phase, def, fall>>
     \/ /\ phase \in Resting /\ UNCHANGED <<op, next, coming>>
        /\ \/ o = "replace" /\ def' = n /\ fall' = b /\ Lands(n)
           \/ o = "restart" /\ UNCHANGED <<def, fall>> /\ Lands(def)
           \/ o = "off" /\ UNCHANGED def /\ fall' = None /\ phase' = "off"
  /\ cold' = (IF op' = op /\ phase \in Resting THEN cold ELSE c)
  /\ owed' = (IF o = "restart" /\ ~c THEN owed ELSE None)
  /\ IF c /\ (held # None \/ (phase = "exporting" /\ ~given)) /\ Wrong # "warm"
     THEN /\ barred' = barred \cup {IF phase = "exporting" THEN run ELSE held} /\ given' = (phase = "exporting")
          /\ held' = None /\ outcomes' = outcomes + 1 /\ UNCHANGED attempts
     ELSE /\ UNCHANGED given
          /\ barred' = (IF c /\ held # None THEN barred \cup {held} ELSE barred)
          \* It was meant for the other definition, or for the one that the call before would have fallen back to.
          /\ IF phase \in Resting /\ o = "replace" /\ held # None /\ Wrong # "any-call" THEN held' = None /\ outcomes' = outcomes + 1 /\ UNCHANGED attempts ELSE Swept(held, 0, 0)

(* ---- the stop ---- *)
Drained ==
  /\ phase = "draining"
  /\ LET due == PassesOn(host, def, op, next, coming)
     IN /\ phase' = (IF due /\ ~cold THEN "exporting" ELSE "closing")
        /\ barred' = (IF due /\ cold THEN barred \cup {run} ELSE barred)
        /\ UNCHANGED <<host, def, run, op, next, cold, given, there, calls, coming, fall, spare, owed>> /\ Ups
        /\ Swept(held, IF due THEN 1 ELSE 0, IF due /\ cold THEN 1 ELSE 0)
Exported(ok) ==
  /\ phase = "exporting" /\ phase' = "closing" /\ given' = FALSE
  /\ owed' = (IF ok /\ ~given /\ op = "replace" /\ coming # None THEN run ELSE None)
  /\ UNCHANGED <<host, def, run, op, next, cold, barred, there, calls, coming, fall, spare>> /\ Ups
  /\ IF given THEN Swept(None, 0, 0) ELSE IF ok THEN Swept(run, 0, 0) ELSE Swept(None, 0, 1)
Closed ==
  /\ phase \in {"closing", "discarding"} /\ CarriesOut
  /\ UNCHANGED <<host, run, there, calls, spare, owed>> /\ Ups /\ Warm /\ Swept(held, 0, 0)

(* ---- the build ---- *)
Begin ==
  /\ host = "open" /\ phase = "queued" /\ run < MaxRuns /\ phase' = "building" /\ run' = run + 1
  /\ UNCHANGED <<host, def, op, next, there, calls, coming, fall, spare, owed>> /\ Ups /\ Warm /\ Swept(held, 0, 0)
Unwanted == host = "closing" \/ op # None \/ ~there
Built ==
  /\ phase = "building"
  /\ phase' = IF Unwanted THEN "discarding" ELSE IF held # None /\ def \in Speaks THEN "importing" ELSE "active"
  /\ lastUp' = (IF phase' = "active" THEN run ELSE lastUp) /\ owed' = (IF phase' = "active" THEN None ELSE owed)
  /\ UNCHANGED <<host, def, run, op, next, there, calls, coming, fall, spare, owners>> /\ Warm /\ Swept(held, 0, 0)
Fails ==
  /\ phase = "building" /\ phase' = "clearing"
  /\ UNCHANGED <<host, def, run, op, next, there, calls, coming, fall, spare, owed>> /\ Ups /\ Warm /\ Swept(held, 0, 0)
Cleared ==
  /\ phase = "clearing"
  /\ IF op = None THEN phase' = "failed" /\ UNCHANGED <<def, op, next, coming, fall>> ELSE CarriesOut
  /\ UNCHANGED <<host, run, there, calls, spare, owed>> /\ Ups /\ Warm /\ Swept(held, 0, 0)
(* "ok": it has the state. "cold": its version is not accepted, or does not decode. "fails": the import does, maybe halfway. *)
Imported(how) ==
  /\ phase = "importing"
  /\ LET discards == host = "closing"
         ups == ~discards /\ how # "fails"
         \* The state goes back to where it waits, which is another attempt.
         returns == ~discards /\ how = "fails" /\ Back(op, fall) /\ Wrong # "forever"
     IN /\ phase' = IF discards THEN "discarding" ELSE IF ups THEN "active" ELSE "clearing"
        /\ owners' = (IF ups /\ how = "ok" THEN [owners EXCEPT ![held] = @ + 1] ELSE owners)
        /\ lastUp' = (IF ups THEN run ELSE lastUp) /\ owed' = (IF ups THEN None ELSE owed)
        /\ spare' = (IF ups /\ Keeps = "call" /\ fall # None THEN held ELSE None)
        /\ held' = (IF returns \/ (Wrong = "again" /\ ups /\ fall # None) THEN held ELSE None)
        /\ attempts' = attempts + (IF returns THEN 1 ELSE 0) /\ outcomes' = outcomes + 1
  /\ Warm /\ UNCHANGED <<host, def, run, op, next, there, calls, coming, fall>>

(* ---- the rest of the call that named a rollback ---- *)
(* Nothing of the new version runs: the other definition takes its place at once. *)
UndoDown ==
  /\ host = "open" /\ fall # None /\ op = None /\ phase \in {"failed", "waiting"}
  /\ def' = fall /\ fall' = None /\ Lands(fall) /\ owed' = None /\ spare' = None
  /\ UNCHANGED <<host, run, op, next, there, calls, coming>> /\ Ups /\ Warm
  /\ IF fall \in Speaks THEN Swept(held, 0, 0) ELSE held' = None /\ UNCHANGED attempts /\ outcomes' = outcomes + (IF held # None THEN 1 ELSE 0)
(* It is up, and somebody that ran before cannot run with it: a replacement like any other, so the new version hands its state on if the old one reads that. *)
UndoUp ==
  /\ host = "open" /\ fall # None /\ op = None /\ phase = "active"
  /\ op' = "replace" /\ next' = fall /\ coming' = None /\ fall' = None /\ cold' = FALSE /\ owed' = None /\ spare' = None
  /\ UNCHANGED <<host, def, run, there, calls, given, barred>> /\ Ups
  /\ IF spare # None THEN phase' = "closing" /\ Swept(spare, 1, 0) ELSE phase' = "draining" /\ Swept(held, 0, 0)
(* The new version stands, a gate refuses the way back, or another call was there first. *)
CallEnds ==
  /\ fall # None /\ fall' = None /\ owed' = None /\ spare' = None
  /\ UNCHANGED <<host, phase, def, run, op, next, there, calls, coming>> /\ Ups /\ Warm /\ Swept(held, 0, 0)

(* ---- around it ---- *)
Leaves ==
  /\ there /\ there' = FALSE
  /\ phase' = CASE phase = "active" -> "closing" [] phase = "queued" -> "waiting" [] OTHER -> phase
  /\ UNCHANGED <<host, def, run, op, next, calls, coming, fall, spare, owed>> /\ Ups /\ Warm /\ Swept(held, 0, 0)
Returns ==
  /\ (~there \/ phase = "waiting") /\ there' = TRUE /\ phase' = IF phase = "waiting" /\ host = "open" THEN "queued" ELSE phase
  /\ UNCHANGED <<host, def, run, op, next, calls, coming, fall, spare, owed>> /\ Ups /\ Warm /\ Swept(held, 0, 0)
Close ==
  /\ host = "open" /\ host' = "closing"
  /\ phase' = CASE phase \in {"active", "draining"} -> "closing" [] phase \in Resting -> "off" [] OTHER -> phase
  /\ op' = IF phase \in {"building", "clearing", "importing", "exporting", "discarding", "closing", "draining"} THEN "off" ELSE op
  /\ owed' = None
  /\ UNCHANGED <<def, run, next, there, calls, coming, fall, spare>> /\ Ups /\ Warm /\ Swept(held, 0, 0)

Steps == Drained \/ Exported(TRUE) \/ Exported(FALSE) \/ Closed \/ Begin \/ Built \/ Fails \/ Cleared \/ \E how \in {"ok", "cold", "fails"} : Imported(how)
Ends == UndoDown \/ UndoUp \/ CallEnds
Next ==
  \/ Steps \/ Ends \/ Leaves \/ Returns \/ Close
  \/ \E o \in {"replace", "restart", "off"}, n \in Defs, c \in BOOLEAN, b \in Defs \cup {None} :
       (o # "replace" => n = 1 /\ b = None) /\ (o = "off" => ~c) /\ Call(o, n, c, b)
Spec == Init /\ [][Next]_vars /\ WF_vars(Steps) /\ WF_vars(Ends)

OneOutcome == attempts = outcomes + (IF held # None THEN 1 ELSE 0) + (IF phase = "exporting" /\ ~given THEN 1 ELSE 0)
OneOwner == \A n \in 1..MaxRuns : owners[n] <= 1
ColdIsCold == \A n \in barred : owners[n] = 0
(* Once the call is over nothing is held but on the way to the next run. *)
NotAfterTheCall == held # None => fall # None \/ phase = "importing" \/ (host = "open" /\ phase \in {"closing", "discarding", "queued", "building", "clearing"})
(* What a run gets is the state of the one that served last. *)
Newest == [][\A n \in 1..MaxRuns : owners'[n] # owners[n] => n = lastUp]_vars
(* The version that comes back before anything else went up has its state. *)
ComesBack == [][UndoDown /\ owed # None /\ def' \in Speaks /\ phase' = "queued" => held' = owed]_vars
LetGo == held # None ~> held = None \/ run = MaxRuns
(* Not a property: shows that the case is reached. *)
NeverBack == [][~(UndoDown /\ held' # None /\ phase' = "queued")]_vars
=============================================================================
