------------------------- MODULE StopProtocolBounds -------------------------
(* The finite cases that TLC goes through: a .cfg file can name these, but not write them. *)
EXTENDS StopProtocol, TLC

(* C uses B, and B uses A *)
Chain == [p \in Plugins |-> CASE p = "A" -> {} [] p = "B" -> {"A"} [] p = "C" -> {"B"}]
(* B and C use A, and D uses both *)
Diamond == [p \in Plugins |-> CASE p = "A" -> {} [] p = "B" -> {"A"} [] p = "C" -> {"A"} [] p = "D" -> {"B", "C"}]
Pair == [p \in Plugins |-> IF p = "B" THEN {"A"} ELSE {}]

(* A caller from outside uses the first and the last plugin at once; the last plugin itself uses the first *)
Last == IF "D" \in Plugins THEN "D" ELSE IF "C" \in Plugins THEN "C" ELSE "B"
LeasedOn == [l \in Leases |-> IF l = "outside" THEN {"A", Last} ELSE {"A"}]
HeldBy == [l \in Leases |-> IF l = "outside" THEN None ELSE Last]

Every(targets, ops) == [target : targets, op : ops, mode : {"abort", "park", "revoke"}]
AnyAsk == Every(Plugins, {"remove", "restart", "replace"})
(* Enough where the chain has gone through every mix: a later one always takes over, where others would be refused or join, and end at once. *)
Replace == Every(Plugins, {"replace"})
AnyOrder == Permutations(Calls)
(* What a call asked for is not read any more once it is done and nothing goes under it: states that differ in that alone are one. *)
(* Not for liveness, where TLC allows neither this nor the symmetry. *)
Seen == <<phase, want, drive, awaited, stage, runs, lease, inRun, call, host,
          [c \in Calls |-> IF call[c] = "done" /\ \A p \in Plugins : drive[p] # c /\ awaited[p] # c THEN NoAsk ELSE ask[c]]>>
=============================================================================
