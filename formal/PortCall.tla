------------------------------ MODULE PortCall ------------------------------
(***************************************************************************)
(* The host asks ports of the application that have to answer              *)
(* (packages/core/src/Port.ts: askPort; internal/detached.ts: detached;    *)
(* OperationGate.ts: ask; Oversight.ts: overseen), while callers leave and  *)
(* the host closes. A port may answer, die or never answer, and may not     *)
(* let itself be interrupted: then it goes on, and may say something late.  *)
(* Mutant leaves out one guard; "none" is what the code does.               *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Port.ts: askPort
   internal/detached.ts: detached
   OperationGate.ts: ask
   Oversight.ts: overseen *)
CONSTANTS
  Gates,     \* the asks of the gate, each for one change that a closing host waits for
  Others,    \* those of the policy and the fingerprinter: the host may close meanwhile
  Mutant

Asks == Gates \cup Others

VARIABLES
  ask,       \* ask -> "idle" | "waits" | its outcome
  port,      \* ask -> the fiber of the port: "none" | "runs" | "stopped" | what it said: "yes" | "no" | "defect"
  endless,   \* ask -> whether it has no limit: `timeouts.gate` is "forever"
  stubborn,  \* ask -> whether the port lets nobody interrupt it
  told,      \* ask -> whether the interruption has been sent to the port
  left,      \* ask -> whether its caller was interrupted
  change,    \* gate -> "none" | "made" | "refused": the change that it is asked about
  host       \* "open" | "closing" | "closed"
vars == <<ask, port, endless, stubborn, told, left, change, host>>

Outcomes == {"answered", "refused", "defect", "timed out", "host-closed", "caller-interrupted"}
Said == {"yes", "no", "defect"}
Over(a) == ask[a] \in Outcomes

Init ==
  /\ ask = [a \in Asks |-> "idle"] /\ port = [a \in Asks |-> "none"] /\ stubborn = [a \in Asks |-> FALSE] /\ endless = [a \in Asks |-> FALSE]
  /\ told = [a \in Asks |-> FALSE] /\ left = [a \in Asks |-> FALSE]
  /\ change = [a \in Gates |-> "none"] /\ host = "open"

(* The call looks whether the host is open and then asks, so the close may come in between: the ask can begin while it closes. *)
Begin(a) ==
  /\ ask[a] = "idle" /\ host # "closed"
  /\ ask' = [ask EXCEPT ![a] = "waits"] /\ port' = [port EXCEPT ![a] = "runs"]
  /\ \E s \in BOOLEAN : stubborn' = [stubborn EXCEPT ![a] = s]
  /\ \E e \in BOOLEAN : (e => a \in Gates) /\ endless' = [endless EXCEPT ![a] = e]
  /\ UNCHANGED <<told, left, change, host>>
(* A deadline that has passed asks nobody. *)
Past(a) ==
  /\ ask[a] = "idle" /\ host # "closed" /\ ask' = [ask EXCEPT ![a] = "timed out"]
  /\ UNCHANGED <<port, endless, stubborn, told, left, change, host>>

(* ---- the port, in a fiber of its own ---- *)
Say(a) ==
  /\ port[a] = "runs" /\ \E s \in Said : port' = [port EXCEPT ![a] = s]
  /\ UNCHANGED <<ask, endless, stubborn, told, left, change, host>>
Stop(a) ==
  /\ port[a] = "runs" /\ told[a] /\ ~stubborn[a] /\ port' = [port EXCEPT ![a] = "stopped"]
  /\ UNCHANGED <<ask, endless, stubborn, told, left, change, host>>

(* ---- the wait, which the first of these ends ---- *)
Meaning(s) == CASE s = "yes" -> "answered" [] s = "no" -> "refused" [] s = "defect" -> IF Mutant = "defect-passes" THEN "answered" ELSE "defect"
Hear(a) ==
  /\ ask[a] = "waits" \/ (Mutant = "late-counts" /\ ask[a] = "timed out")
  /\ port[a] \in Said /\ ask' = [ask EXCEPT ![a] = Meaning(port[a])]
  /\ UNCHANGED <<port, endless, stubborn, told, left, change, host>>
(* Whatever else ends it sends an interruption to the port, and does not wait for that. *)
GivesUp(a, outcome) ==
  /\ ask[a] = "waits"
  /\ told' = [told EXCEPT ![a] = Mutant # "leaves-port"]
  /\ IF Mutant = "awaits-port" /\ port[a] = "runs" THEN ~told[a] /\ UNCHANGED ask ELSE ask' = [ask EXCEPT ![a] = outcome]
  /\ UNCHANGED <<port, endless, stubborn, left, change, host>>
TimesOut(a) == ~endless[a] /\ Mutant # "no-port-limit" /\ GivesUp(a, "timed out")
SeesClose(a) == a \in Gates /\ host = "closing" /\ Mutant # "close-unseen" /\ GivesUp(a, "host-closed")
SeesLeft(a) == left[a] /\ Mutant # "deaf" /\ GivesUp(a, "caller-interrupted")

(* ---- what follows ---- *)
(* `change` looks again in its commit: the host may have begun to close since the approval. *)
Change(a) ==
  /\ a \in Gates /\ change[a] = "none" /\ (Over(a) \/ (Mutant = "hasty" /\ ask[a] = "waits"))
  /\ change' = [change EXCEPT ![a] = IF (ask[a] = "answered" \/ Mutant = "hasty") /\ (host = "open" \/ Mutant = "stale-yes") THEN "made" ELSE "refused"]
  /\ UNCHANGED <<ask, port, endless, stubborn, told, left, host>>
Leave(a) == /\ ask[a] = "waits" /\ ~left[a] /\ left' = [left EXCEPT ![a] = TRUE]
            /\ UNCHANGED <<ask, port, endless, stubborn, told, change, host>>
Close == host = "open" /\ host' = "closing" /\ UNCHANGED <<ask, port, endless, stubborn, told, left, change>>
(* `settledUp`: after the last call that it has let in. *)
Closed ==
  /\ host = "closing" /\ (\A a \in Gates : ask[a] = "idle" \/ change[a] # "none")
  /\ host' = "closed" /\ UNCHANGED <<ask, port, endless, stubborn, told, left, change>>

Wait(a) == Hear(a) \/ TimesOut(a) \/ SeesClose(a) \/ SeesLeft(a)
Next == Close \/ Closed \/ \E a \in Asks : Begin(a) \/ Past(a) \/ Say(a) \/ Stop(a) \/ Wait(a) \/ Change(a) \/ Leave(a)
(* Nobody has to answer, to leave or to close. Every limit passes at some time. *)
Spec == Init /\ [][Next]_vars /\ WF_vars(Closed)
        /\ \A a \in Asks : WF_vars(Stop(a)) /\ WF_vars(TimesOut(a)) /\ WF_vars(SeesClose(a)) /\ WF_vars(SeesLeft(a)) /\ WF_vars(Change(a))

(* An ask has one outcome, and what the port says later is not another (BEH-BR-221, 274). *)
Once == [][\A a \in Asks : Over(a) => ask'[a] = ask[a]]_vars
(* Only a yes is one: whatever else a port does is a refusal (BEH-BR-221, 274; INV-BR-027). *)
OnlyYes == \A a \in Asks : ask[a] = "answered" => port[a] = "yes"
(* Nothing is changed without an answer, or once the host closes (BEH-BR-108, 218). *)
OnlyApproved == \A a \in Gates : change[a] = "made" => ask[a] = "answered"
NoneOnceClosing == [][\A a \in Gates : change[a] = "none" /\ change'[a] = "made" => host = "open"]_vars
(* Whoever has a limit is told in time, whatever the port does (BEH-BR-188, 221, 274). *)
EndsInTime == \A a \in Asks : ask[a] = "waits" /\ ~endless[a] ~> Over(a)
(* So is whoever leaves, also without a limit (BEH-BR-188). *)
LeavingEnds == \A a \in Asks : left[a] ~> Over(a)
(* No gate keeps a host open (BEH-BR-108). *)
CloseEnds == host = "closing" ~> host = "closed"
(* A port that nobody waits for any more is stopped, if it lets itself be (BEH-BR-188, 221). *)
PortsStop == \A a \in Asks : Over(a) /\ port[a] = "runs" /\ ~stubborn[a] ~> port[a] # "runs"
=============================================================================
