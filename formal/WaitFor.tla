------------------------------ MODULE WaitFor ------------------------------
(***************************************************************************)
(* One call that takes several services at once and waits for those that    *)
(* are missing, for a time (packages/core/src/ServiceWait.ts), while the   *)
(* plugins that provide them come and go. To ask is one step: it takes all *)
(* or none (`admit` in Lease.ts). Between two looks any number of changes  *)
(* can pass unseen. The work of the call may itself lack a service.        *)
(* Mutant leaves out one guard; "none" is what the code does, and          *)
(* "first-missed" what it did before ServiceWait.ts was there.               *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   ServiceWait.ts: prospectOf, prospectOfAll, makeServiceWait
   Lease.ts: makeLeases *)
EXTENDS Naturals
CONSTANTS
  Services,  \* 1..n, in the order in which a missing one is named
  Time,      \* how often the clock ticks before the time is up
  Mutant

VARIABLES
  plugin,  \* service -> its provider: "none" | "coming" | "active" | "down" (failed, off, asleep, or it waits for one that is) | "held" (it stops, and waits for the caller)
  call,    \* "asks" | "waits" | "asks last" | "works" | the outcome: "done" | "unavailable"
  left,    \* the ticks that are left
  begun,   \* how often the work has begun
  lacked,  \* what was missing when it asked: a set of services
  news,    \* whether anything has changed since it asked
  reason   \* why it asks for the last time: "" | "time" | "nobody"
vars == <<plugin, call, left, begun, lacked, news, reason>>

Over == {"done", "unavailable"}
Missing == {s \in Services : plugin[s] # "active"}
First(S) == CHOOSE s \in S : \A t \in S : s <= t
Init == plugin \in [Services -> {"none", "coming", "active", "down", "held"}] /\ call = "asks" /\ left = Time /\ begun = 0 /\ lacked = {} /\ news = FALSE /\ reason = ""

(* ---- the plugins ---- *)
Change(s, to) == plugin[s] # to /\ call \notin Over /\ plugin' = [plugin EXCEPT ![s] = to] /\ news' = TRUE /\ UNCHANGED <<call, left, begun, lacked, reason>>
(* One that waits for the caller comes to nothing else before the call has ended. *)
Others == \E s \in Services : plugin[s] # "held" /\ \E to \in {"none", "coming", "active", "down", "held"} : Change(s, to)

(* ---- the call ---- *)
Ask ==
  /\ call \in {"asks", "asks last"}
  /\ lacked' = Missing /\ news' = FALSE
  /\ IF Missing = {} THEN call' = "works" /\ begun' = begun + 1
     ELSE call' = (IF call = "asks" THEN "waits" ELSE "unavailable") /\ begun' = begun
  /\ left' = IF Mutant = "new-time" /\ call' = "waits" THEN Time ELSE left
  /\ UNCHANGED <<plugin, reason>>
(* Which of them it looks at. *)
Judged == IF Mutant = "first-missed" /\ lacked # {} THEN {First(lacked)} ELSE Services
Brings(s) == plugin[s] \in {"none", "coming"} \/ (Mutant = "blind-to-holds" /\ plugin[s] = "held")
Look ==
  /\ call = "waits" /\ (Mutant = "only-news" => news)
  /\ \/ (\A s \in Judged : plugin[s] = "active") /\ call' = "asks" /\ reason' = reason
     \/ (\E s \in Judged : plugin[s] # "active" /\ ~Brings(s)) /\ call' = (IF Mutant = "old-answer" THEN "unavailable" ELSE "asks last") /\ reason' = "nobody"
     \/ Mutant = "asks-anyhow" /\ call' = "asks" /\ reason' = reason
  /\ UNCHANGED <<plugin, left, begun, lacked, news>>
Tick == call = "waits" /\ left > 0 /\ left' = left - 1 /\ UNCHANGED <<plugin, call, begun, lacked, news, reason>>
TimeUp == call = "waits" /\ left = 0 /\ reason' = "time" /\ call' = (IF Mutant = "old-answer" THEN "unavailable" ELSE "asks last") /\ UNCHANGED <<plugin, left, begun, lacked, news>>
(* What the work fails with for want of another service looks the same from outside. *)
WorkEnds == call = "works" /\ call' \in (IF Mutant = "begins-again" THEN {"done", "asks"} ELSE {"done"}) /\ UNCHANGED <<plugin, left, begun, lacked, news, reason>>

Next == Others \/ Ask \/ Look \/ Tick \/ TimeUp \/ WorkEnds
Spec == Init /\ [][Next]_vars /\ WF_vars(Ask) /\ WF_vars(Look) /\ WF_vars(WorkEnds)
(* For the one property that needs time to pass: it does so however often the services come and go, so strong fairness. *)
Timed == Spec /\ SF_vars(Tick) /\ SF_vars(TimeUp)

BeginsOnce == begun <= 1
(* It asks again only for a reason: something has changed, or it is the last time. *)
NoIdleAsk == [][call = "waits" /\ call' = "asks" => news]_vars
(* It gives up only when the time is up or nobody brings one of them. *)
NotTooSoon == [][call = "waits" /\ call' = "asks last" => (reason' = "time" /\ left = 0) \/ (reason' = "nobody" /\ \E s \in Services : plugin[s] \in {"down", "held"})]_vars
(* "unavailable" is so at that moment. *)
SaysWhatIsSo == [][call # "unavailable" /\ call' = "unavailable" => Missing # {}]_vars
(* No time has to pass for these two. *)
HopelessEnds == \A s \in Services : <>[](plugin[s] \in {"down", "held"}) => <>(call \in Over)
TakesWhatIsThere == <>[](Missing = {}) => <>(call \in Over)
EndsInTime == <>(call \in Over)
=============================================================================
