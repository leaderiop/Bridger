---------------------------- MODULE LateWarning ----------------------------
(***************************************************************************)
(* What the host tells of once `stallWarning` has passed (packages/core/   *)
(* src/LateWarnings.ts: follows, opened, onceARun, isStill). One id has    *)
(* one registration after another, each with one status object after        *)
(* another, and a run that may come back from a stop. "waiting" stands     *)
(* for "dormant" too. One realm name has one realm after another; realm 0  *)
(* stands for the whole host, which is not retired. A timer has any        *)
(* length: it looks at any moment after it was armed.                      *)
(* Mutant leaves out one guard; "none" is what the code does. "each-stay"  *)
(* and "while-closing" are the code before `LateWarnings` was there.       *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   LateWarnings.ts: now, later, isStill, stalled, sleeps, onceARun, ofRuns, follows, opened *)
EXTENDS Naturals, FiniteSets
CONSTANTS
  Regs,       \* 1..n: the registrations of the id
  Stays,      \* 1..n: the status objects of each
  Lives,      \* 0..n: the whole host, and the realms of the name
  Mutant

VARIABLES
  now,        \* the registration that is installed, or 0
  last,       \* the one that was installed last, or 0
  state,      \* registration -> "none" | "waiting" | "active" | "stopping". One that is removed keeps what it had
  stay,       \* registration -> its status object
  run,        \* registration -> its run, the one before included
  lacks,      \* registration -> whether it lacks what a warning in this state would be about
  realm,      \* life -> "none" | "open" | "retiring" | "gone"
  unmet,      \* life -> whether what was given for it is for something that nobody provides
  host,       \* "open" | "closing": also when it has closed and its scope is still open | "over": so is its scope
  timers,     \* those that have not looked yet
  told        \* what each warning was about -> how often it was told
plugin == <<now, last, state, stay, run, lacks>>
realms == <<realm, unmet>>
vars == <<plugin, realms, host, timers, told>>

Subjects == ({"wait", "run"} \X Regs \X Stays) \cup ({"realm"} \X Lives \X {0})
(* `was`: the status object when it was armed, for a run too. *)
Timers == [about : Subjects, was : Stays \cup {0}]
Waits(r, s) == [about |-> <<"wait", r, s>>, was |-> s]
Runs(r, n, s) == [about |-> <<"run", r, n>>, was |-> s]
Opened(n) == [about |-> <<"realm", n, 0>>, was |-> 0]
Kind(s) == s[1]
Of(s) == s[2]

(* What a warning is about is there: for a run whatever its stops came to, for a wait in this very stay. *)
Here(s) ==
  CASE Kind(s) = "wait" -> now = Of(s) /\ state[Of(s)] = "waiting" /\ stay[Of(s)] = s[3]
    [] Kind(s) = "run" -> now = Of(s) /\ state[Of(s)] = "active" /\ run[Of(s)] = s[3]
    [] Kind(s) = "realm" -> realm[Of(s)] = "open"
Lacks(s) == IF Kind(s) = "realm" THEN unmet[Of(s)] ELSE lacks[Of(s)]

Init ==
  /\ now = 0 /\ last = 0 /\ host = "open"
  /\ state = [r \in Regs |-> "none"] /\ stay = [r \in Regs |-> 0] /\ run = [r \in Regs |-> 0] /\ lacks = [r \in Regs |-> FALSE]
  /\ realm = [n \in Lives |-> IF n = 0 THEN "open" ELSE "none"] /\ unmet \in [Lives -> BOOLEAN]
  /\ timers = {Opened(n) : n \in Lives \cap {0}} /\ told = [s \in Subjects |-> 0]

(* ---- a plugin: `follows` arms when it comes to a state in which it lacks something ---- *)
Comes(r, to, isNew, lack) ==
  /\ stay[r] + 1 \in Stays /\ stay' = [stay EXCEPT ![r] = @ + 1]
  /\ state' = [state EXCEPT ![r] = to]
  /\ run' = IF isNew THEN [run EXCEPT ![r] = @ + 1] ELSE run
  /\ lacks' = [lacks EXCEPT ![r] = lack]
  /\ LET armed == IF to = "waiting" THEN {Waits(r, stay'[r])}
                  ELSE IF to = "active" /\ (isNew \/ Mutant # "first-only") THEN {Runs(r, run'[r], stay'[r])} ELSE {}
     IN timers' = IF lack THEN timers \cup armed ELSE timers
  /\ UNCHANGED <<realms, host, told>>
Install(r) ==
  /\ host = "open" /\ now = 0 /\ r = last + 1 /\ now' = r /\ last' = r
  /\ \E to \in {"waiting", "active"}, lack \in BOOLEAN : Comes(r, to, to = "active", lack)
Starts(r) == now = r /\ host = "open" /\ state[r] = "waiting" /\ (\E lack \in BOOLEAN : Comes(r, "active", TRUE, lack)) /\ UNCHANGED <<now, last>>
(* Another definition, which waits as well. *)
Replaced(r) == now = r /\ host = "open" /\ state[r] = "waiting" /\ (\E lack \in BOOLEAN : Comes(r, "waiting", FALSE, lack)) /\ UNCHANGED <<now, last>>
Stops(r) == now = r /\ host = "open" /\ state[r] = "active" /\ Comes(r, "stopping", FALSE, lacks[r]) /\ UNCHANGED <<now, last>>
(* The stop is taken back: the same run, with a status object of its own. *)
Undone(r) == now = r /\ host = "open" /\ state[r] = "stopping" /\ Comes(r, "active", FALSE, lacks[r]) /\ UNCHANGED <<now, last>>
WaitsAgain(r) == now = r /\ host = "open" /\ state[r] = "stopping" /\ (\E lack \in BOOLEAN : Comes(r, "waiting", FALSE, lack)) /\ UNCHANGED <<now, last>>
Removed(r) == now = r /\ state[r] \in {"waiting", "stopping"} /\ now' = 0 /\ UNCHANGED <<last, state, stay, run, lacks, realms, host, timers, told>>
(* What it lacked has come: the registry is made, the entry added. *)
Fixed(r) == now = r /\ lacks[r] /\ lacks' = [lacks EXCEPT ![r] = FALSE] /\ UNCHANGED <<now, last, state, stay, run, realms, host, timers, told>>

(* ---- realms: `opened` arms whatever is provided by then ---- *)
Open(n) ==
  /\ host = "open" /\ realm[n] = "none" /\ (n > 1 => realm[n - 1] = "gone")
  /\ realm' = [realm EXCEPT ![n] = "open"] /\ timers' = (IF Mutant = "host-only" THEN timers ELSE timers \cup {Opened(n)})
  /\ UNCHANGED <<plugin, unmet, host, told>>
Retire(n) ==
  /\ \/ realm[n] = "open" /\ realm' = [realm EXCEPT ![n] = "retiring"]
     \/ realm[n] = "retiring" /\ realm' = [realm EXCEPT ![n] = "gone"]
  /\ UNCHANGED <<plugin, unmet, host, timers, told>>
(* A provider comes, or goes. *)
Provided(n) == unmet' = [unmet EXCEPT ![n] = ~@] /\ UNCHANGED <<plugin, realm, host, timers, told>>

(* ---- the host ---- *)
Closes ==
  /\ host = "open" /\ host' = "closing"
  /\ IF now # 0 /\ state[now] = "active" THEN state' = [state EXCEPT ![now] = "stopping"] /\ UNCHANGED now
     ELSE IF now # 0 /\ state[now] = "waiting" THEN now' = 0 /\ UNCHANGED state
     ELSE UNCHANGED <<now, state>>
  /\ UNCHANGED <<last, stay, run, lacks, realms, timers, told>>
ScopeEnds == host = "closing" /\ host' = "over" /\ timers' = (IF Mutant = "outlives" THEN timers ELSE {}) /\ UNCHANGED <<plugin, realms, told>>

(* ---- the look ---- *)
Finds(t) ==
  LET s == t.about IN
  CASE Kind(s) = "wait" ->
         CASE Mutant = "by-state" -> now = Of(s) /\ state[Of(s)] = "waiting"
           [] Mutant = "by-id" -> now # 0 /\ state[now] = "waiting" /\ stay[now] = s[3]
           [] Mutant = "left-behind" -> state[Of(s)] = "waiting" /\ stay[Of(s)] = s[3]
           [] OTHER -> Here(s)
    [] Kind(s) = "run" ->
         CASE Mutant = "each-stay" -> Here(s) /\ stay[Of(s)] = t.was
           [] Mutant = "stopping-too" -> now = Of(s) /\ state[Of(s)] \in {"active", "stopping"} /\ run[Of(s)] = s[3] /\ told[s] = 0
           [] OTHER -> Here(s) /\ told[s] = 0
    [] Kind(s) = "realm" ->
         CASE Mutant = "no-realm-check" -> TRUE
           [] Mutant = "realm-by-name" -> Of(s) = 0 \/ \E n \in Lives \ {0} : realm[n] = "open"
           [] OTHER -> Here(s)
Look(t) ==
  /\ timers' = timers \ {t}
  /\ LET tells == /\ Finds(t)
                  /\ (Lacks(t.about) \/ Mutant = "no-second-look")
                  /\ (host = "open" \/ Mutant = "while-closing")
     IN told' = IF tells THEN [told EXCEPT ![t.about] = @ + 1] ELSE told
  /\ UNCHANGED <<plugin, realms, host>>

Next ==
  \/ \E r \in Regs : Install(r) \/ Starts(r) \/ Replaced(r) \/ Stops(r) \/ Undone(r) \/ WaitsAgain(r) \/ Removed(r) \/ Fixed(r)
  \/ \E n \in Lives \ {0} : Open(n) \/ Retire(n)
  \/ \E n \in Lives : Provided(n)
  \/ Closes \/ ScopeEnds
  \/ \E t \in timers : Look(t)
(* Time passes: each timer looks at some time, and nothing else has to happen. *)
Spec == Init /\ [][Next]_vars /\ WF_vars(\E t \in timers : Look(t))

(* A warning is about what is there now, and lacks it now (BEH-BR-120, 151, 250, 265). *)
ToldIsTrue == [][\A s \in Subjects : told'[s] # told[s] => Here(s) /\ Lacks(s)]_vars
(* One for each stall and each activation (BEH-BR-120, 250), and one look at what was given for a realm (BEH-BR-265). *)
ToldOnce == \A s \in Subjects : told[s] <= 1
(* What a host that closes takes away is no mistake of anybody. For plugins their states say so already: only what was given for a realm needs it. *)
NothingOnceClosing == [][told' # told => host = "open"]_vars
TimersEnd == host = "over" => timers = {}
(* What stays, and goes on lacking what it lacked when it came, is told of: a run also when stops of it were undone. *)
LastingIsTold == \A s \in Subjects : Kind(s) # "realm" => (<>[](Here(s) /\ Lacks(s) /\ host = "open") => <>(told[s] > 0))
(* The same for what was given for a realm, or for the host, if nobody ever provided it. *)
RealmsLookedAt == \A n \in Lives : [](realm[n] = "open" => unmet[n]) /\ <>[](realm[n] = "open" /\ host = "open") => <>(told[<<"realm", n, 0>>] > 0)
=============================================================================
