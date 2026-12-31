------------------------------ MODULE OwnWait ------------------------------
(***************************************************************************)
(* One caller that keeps plugins from stopping, and waits for one of them  *)
(* or for another (packages/core/src/Reentrancy.ts; `decide` in            *)
(* Operations.ts, `dismiss` in Children.ts, `rest` in Settling.ts), while  *)
(* others, who hold nothing, stop plugins, and builds end or fail          *)
(* (Stops.ts). It holds leases, or is the build of a plugin, its finalizer *)
(* or a cleanup that runs again.                                           *)
(* No drain has a limit here: with one every wait ends, late. A stop is    *)
(* not taken back either: that needs a limit, or a call for it.            *)
(* A call that is refused goes on waiting here all the same, as "would":   *)
(* so one sees whether it had to be. As things stand then: no build fails, *)
(* and nobody stops anything else, which might free what the caller holds. *)
(* Mutant swaps a question for another; "none" is what the code does.      *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Reentrancy.ts: callerHolding
   Children.ts: dismissOnce *)
EXTENDS Naturals, FiniteSets
CONSTANTS
  N,           \* the plugins are 1..N; each uses only those with a lower number
  Four,        \* TRUE: only the graphs in which 2 uses 1 and 4 is a child of 3: those that three plugins cannot show
  MaxStops,    \* how many calls others make
  Mutant

Plugins == 1..N
None == 0
Run == {"building", "up", "draining", "ending", "clearing"}

VARIABLES
  uses,    \* plugin -> what it requires
  parent,  \* plugin -> the one that has mounted it, or None
  st,      \* plugin -> its state. "ending": nothing can undo its stop, its scope may be closing. "down": it stays where it is
  root,    \* plugin -> the plugin whose call it drains for
  goes,    \* those that are gone for good once they have stopped, and those whose build is thrown away
  as,      \* "leases" | "build" | "finalizer" | "cleanup": how the caller holds what it holds
  holds,   \* the plugins it holds
  seen,    \* the same when it made its call
  phase,   \* "works" | "waits" | "would" | "unsure" | "over"
  wait,    \* "stop" | "removal" | "rest": for what it waits
  of,      \* of which plugin
  ended,   \* whether that one has stopped since
  stops    \* how many calls others have made
vars == <<uses, parent, st, root, goes, as, holds, seen, phase, wait, of, ended, stops>>
graph == <<uses, parent, as>>
call == <<holds, seen, phase, wait, of>>

IsOver(p) == IF p = None THEN FALSE ELSE st[p] \notin {"building", "up"}        \* of a parent, if there is one
(* It cannot come back. *)
Lost(p) == IsOver(p) /\ st[p] # "draining"
Deps(x) == {d \in Plugins : st[d] \in Run /\ (x \in uses[d] \/ parent[d] = x)}
Cleaning(x) == {k \in Plugins : parent[k] = x /\ st[k] = "cleaning"}
RECURSIVE Going(_)
Going(x) == {x} \cup UNION {Going(d) : d \in Deps(x)}
RECURSIVE Unsettled(_)
Unsettled(x) ==
  CASE st[x] \in {"building", "clearing", "draining", "ending"} -> TRUE
    [] st[x] = "waiting" -> /\ IF IsOver(parent[x]) THEN Unsettled(parent[x]) ELSE TRUE
                            /\ \A u \in uses[x] : st[u] = "up" \/ Unsettled(u)
    [] OTHER -> FALSE

(* ---- the questions of Reentrancy.ts ---- *)
Held == LET h == IF Mutant = "stale" /\ phase = "waits" THEN seen ELSE holds IN IF Mutant = "steps-only" /\ as = "leases" THEN {} ELSE h
RECURSIVE Closes(_)
Closes(x) == x \in Held \/ \E d \in Deps(x) \cup (IF Mutant = "no-cleanup" THEN {} ELSE Cleaning(x)) : Closes(d)
(* What goes with it and closes already has to be through with that, and what builds may have to: its build can fail. *)
Drains(x) == IF Mutant = "drain-as-close" THEN Closes(x)
             ELSE \E y \in Going(x) : y \in Held \/ (Mutant # "no-end" /\ st[y] \in {"building", "ending", "clearing"} /\ Closes(y))
Stops(x) == Closes(x) \/ (st[x] = "draining" /\ Drains(root[x]))
Removal(c) == Closes(c) \/ (parent[c] # None /\ st[parent[c]] = "draining" /\ Drains(root[parent[c]]))
RECURSIVE Rest(_)
Rest(x) ==
  CASE st[x] = "waiting" -> (IsOver(parent[x]) /\ Rest(parent[x])) \/ \E u \in uses[x] : Rest(u)
    [] st[x] = "building" -> x \in Held
    [] st[x] = "clearing" -> IF Mutant = "no-clearing" THEN x \in Held ELSE Closes(x)
    [] st[x] \in {"draining", "ending"} -> Stops(x)
    [] OTHER -> FALSE
(* Swapped, as "<what is about to be done>-asks-<another question>". *)
HoldsUp(w, x) ==
  CASE w = "stop" -> (CASE Mutant = "stop-asks-closes" -> Closes(x) [] Mutant = "stop-asks-removal" -> Removal(x) [] Mutant = "stop-asks-rest" -> Rest(x) [] OTHER -> Stops(x))
    [] w = "removal" -> (CASE Mutant = "removal-asks-closes" -> Closes(x) [] Mutant = "removal-asks-stop" -> Stops(x) [] Mutant = "removal-asks-rest" -> Rest(x) [] OTHER -> Removal(x))
    [] w = "rest" -> Unsettled(x) /\ (CASE Mutant = "rest-asks-closes" -> Closes(x) [] Mutant = "rest-asks-stop" -> Stops(x) [] Mutant = "rest-asks-removal" -> Removal(x) [] OTHER -> Rest(x))

IsGraph(u, p) ==
  /\ \A x \in Plugins : (\A y \in u[x] : y < x) /\ p[x] < x /\ p[x] \notin u[x]
  /\ Four => u[2] = {1} /\ p[2] = None /\ p[3] = None /\ p[4] = 3 /\ u[4] = {}
Init ==
  /\ uses \in [Plugins -> SUBSET Plugins] /\ parent \in [Plugins -> Plugins \cup {None}] /\ IsGraph(uses, parent)
  /\ st \in [Plugins -> {"up", "building", "waiting", "cleaning"}]
  (* What runs has what it uses; a child is there only while its parent runs. *)
  /\ \A x \in Plugins : /\ st[x] \in {"up", "building"} => \A u \in uses[x] : st[u] = "up"
                        /\ st[x] = "waiting" => \E u \in uses[x] : st[u] # "up"
                        /\ parent[x] # None => st[parent[x]] \in {"up", "building"}
                        /\ st[x] = "cleaning" => parent[x] # None
  /\ root = [x \in Plugins |-> None] /\ goes = {} /\ stops = 0
  /\ \/ as = "leases" /\ holds \in SUBSET {x \in Plugins : st[x] = "up"}
     \/ as = "build" /\ \E x \in Plugins : st[x] = "building" /\ holds = {x}
     \/ as = "cleanup" /\ \E x \in Plugins : st[x] = "cleaning" /\ holds = {x}
     \/ as = "finalizer" /\ holds = {}
  /\ seen = {} /\ phase = "works" /\ wait = "none" /\ of = None /\ ended = FALSE

(* ---- stops ---- *)
Same == UNCHANGED graph /\ UNCHANGED call
(* Nobody else removes a child by its name: an `unmount` that meets that is refused although it might end. *)
(* A call stops `x`, and all that goes with it and is up; what builds is met when that has ended. *)
Begins(x) == /\ st' = [p \in Plugins |-> IF p \in Going(x) /\ st[p] = "up" THEN "draining" ELSE st[p]]
             /\ root' = [p \in Plugins |-> IF p \in Going(x) /\ st[p] = "up" THEN x ELSE root[p]]
Elsewhere == /\ phase # "would" /\ stops < MaxStops /\ stops' = stops + 1 /\ UNCHANGED ended /\ Same
             /\ \E x \in Plugins, gone \in BOOLEAN : (gone => parent[x] = None) /\ st[x] = "up" /\ Begins(x) /\ goes' = IF gone THEN goes \cup {x} ELSE goes
(* A child that is at rest goes when its parent can no longer come back. *)
Dropped(s, over) == [p \in Plugins |-> IF parent[p] \in over /\ s[p] \in {"waiting", "down"} THEN "gone" ELSE s[p]]
(* All that goes with it has drained. *)
Drained(x) ==
  /\ st[x] = "draining" /\ root[x] = x
  /\ \A d \in Going(x) : st[d] = "draining" /\ d \notin holds
  /\ st' = Dropped([p \in Plugins |-> IF p \in Going(x) THEN "ending" ELSE st[p]], Going(x))
  /\ UNCHANGED <<root, goes, stops, ended>> /\ Same
(* What closes takes along what drains only for another plugin. That follows at once, so no call is decided in between: it would be refused although it ends. *)
TakesAlong(x) ==
  /\ st[x] \in {"ending", "clearing"}
  /\ \E d \in Deps(x) : st[d] = "draining" /\ root[d] # d /\ st' = Dropped([st EXCEPT ![d] = "ending"], {d})
  /\ UNCHANGED <<root, goes, stops, ended>> /\ Same
TakesNone == \A x \in Plugins : st[x] \in {"ending", "clearing"} => \A d \in Deps(x) : ~(st[d] = "draining" /\ root[d] # d)
Ready(x) == st[x] \in {"ending", "clearing"} /\ Deps(x) = {} /\ Cleaning(x) = {}
AfterStop(x) == IF x \in goes \/ Lost(parent[x]) THEN "gone" ELSE IF st[x] = "clearing" THEN "down" ELSE "waiting"
Close(x) ==
  /\ Ready(x) /\ x \notin holds
  /\ st' = [st EXCEPT ![x] = AfterStop(x)] /\ root' = [root EXCEPT ![x] = None] /\ goes' = goes \ {x}
  /\ ended' = (ended \/ of = x) /\ UNCHANGED stops /\ Same
Finalizer(x) ==
  /\ as = "finalizer" /\ phase = "works" /\ holds = {} /\ st[x] = "ending" /\ Ready(x) /\ holds' = {x}
  /\ UNCHANGED <<st, root, goes, stops, ended, seen, phase, wait, of>> /\ UNCHANGED graph
Cleaned(x) ==
  /\ st[x] = "cleaning" /\ x \notin holds
  /\ st' = [st EXCEPT ![x] = IF x \in goes \/ Lost(parent[x]) THEN "gone" ELSE "down"] /\ goes' = goes \ {x}
  /\ ended' = (ended \/ of = x) /\ UNCHANGED <<root, stops>> /\ Same

(* ---- builds ---- *)
Starts(x) == /\ st[x] = "waiting" /\ (\A u \in uses[x] : st[u] = "up") /\ ~IsOver(parent[x])
             /\ st' = [st EXCEPT ![x] = "building"] /\ UNCHANGED <<root, goes, stops, ended>> /\ Same
Above(x) == uses[x] \cup (IF parent[x] = None THEN {} ELSE {parent[x]})
Stopping(x, to) == [p \in Plugins |-> IF p = x \/ (p \in Going(x) /\ st[p] = "up") THEN to ELSE st[p]]
(* It joins the stop of what it uses, or is thrown away for that or for a call. *)
Built(x) ==
  /\ st[x] = "building" /\ x \notin holds
  /\ LET lost == {u \in Above(x) : st[u] \in {"ending", "clearing"}} may == {u \in Above(x) : st[u] = "draining"} IN
       IF x \in goes \/ lost # {} THEN st' = Dropped(Stopping(x, "ending"), {x}) /\ UNCHANGED root
       ELSE IF may = {} THEN st' = [st EXCEPT ![x] = "up"] /\ UNCHANGED root
       ELSE \E u \in may : st' = Stopping(x, "draining") /\ root' = [p \in Plugins |-> IF p = x \/ (p \in Going(x) /\ st[p] = "up") THEN root[u] ELSE root[p]]
  /\ UNCHANGED <<goes, stops, ended>> /\ Same
Fails(x) ==
  /\ phase # "would" /\ st[x] = "building" /\ x \notin holds
  /\ st' = Dropped([Stopping(x, "ending") EXCEPT ![x] = "clearing"], {x})
  /\ UNCHANGED <<root, goes, stops, ended>> /\ Same

(* ---- the caller ---- *)
(* Another call, which does not wait for the caller, may take along what drains for one that does. And a build may end well whose failure would have waited for the caller. The code refuses then, and here nobody asks whether it had to. *)
FreedElsewhere ==
  \/ \E y \in Plugins : st[y] = "building" /\ Cleaning(y) \cap holds # {}
  \/ \E y \in Plugins : st[y] = "draining" /\ root[y] = y /\ ~Drains(y) /\ \E x \in Going(y) : st[x] = "draining" /\ Drains(root[x])
(* What the call changes. *)
Changes(w, x) ==
  CASE w = "rest" -> UNCHANGED <<st, root, goes, ended>>
    [] w = "stop" -> /\ IF st[x] = "up" THEN Begins(x) ELSE UNCHANGED <<st, root>>
                     /\ goes' = IF st[x] \in Run \cup {"cleaning"} THEN goes \cup {x} ELSE goes
                     /\ ended' = (st[x] \notin Run \cup {"cleaning"})
    [] w = "removal" -> IF st[parent[x]] = "draining" THEN UNCHANGED <<st, root, goes, ended>>
                        ELSE /\ goes' = goes \cup {x} /\ UNCHANGED <<root, ended>>
                             /\ st' = CASE st[x] \in {"waiting", "down"} -> [st EXCEPT ![x] = "gone"]
                                        [] st[x] = "up" -> Dropped(Stopping(x, "ending"), {x})
                                        [] st[x] = "draining" /\ root[x] # x -> Dropped([st EXCEPT ![x] = "ending"], {x})
                                        [] OTHER -> st
Calls(w, x) ==
  /\ phase = "works" /\ TakesNone /\ holds # {} /\ st[x] # "gone" /\ (w = "removal" => parent[x] # None)
  /\ phase' = (IF HoldsUp(w, x) THEN (IF FreedElsewhere THEN "unsure" ELSE "would") ELSE "waits") /\ wait' = w /\ of' = x /\ seen' = holds
  /\ Changes(w, x) /\ UNCHANGED <<holds, stops>> /\ UNCHANGED graph
(* A wait until it is at rest asks again after each change. *)
GivesUp == /\ phase = "waits" /\ TakesNone /\ wait = "rest" /\ HoldsUp("rest", of)
           /\ phase' = (IF FreedElsewhere THEN "unsure" ELSE "would") /\ UNCHANGED <<holds, seen, wait, of, st, root, goes, stops, ended>> /\ UNCHANGED graph
Finished ==
  CASE wait = "stop" -> ended
    [] wait = "removal" -> st[of] = "gone"
    [] wait = "rest" -> ~Unsettled(of)
Ends == /\ phase = "waits" /\ Finished /\ phase' = "over" /\ holds' = {}
        /\ UNCHANGED <<seen, wait, of, st, root, goes, stops, ended>> /\ UNCHANGED graph
(* One of its leases was taken by whoever has forked it, and ends with that. *)
LeaseEnds == /\ as = "leases" /\ phase \in {"works", "waits"} /\ \E x \in holds : holds' = holds \ {x}
             /\ UNCHANGED <<seen, phase, wait, of, st, root, goes, stops, ended>> /\ UNCHANGED graph

System == GivesUp \/ Ends \/ \E x \in Plugins : Drained(x) \/ TakesAlong(x) \/ Close(x) \/ Finalizer(x) \/ Cleaned(x) \/ Starts(x) \/ Built(x) \/ Fails(x)
Next == Elsewhere \/ LeaseEnds \/ System \/ \E w \in {"stop", "removal", "rest"}, x \in Plugins : Calls(w, x)
Spec == Init /\ [][Next]_vars

(* No call that was let through waits for ever: something else can still happen without the caller. All of that comes to an end. *)
Sound == phase = "waits" => ENABLED System
(* No call was refused that would have ended. A wait until a plugin is at rest might also have ended as something else that it needs fails: it is refused once it can no longer come up. *)
Precise == phase = "would" => IF wait = "rest" THEN st[of] # "up" ELSE ~Finished
=============================================================================
