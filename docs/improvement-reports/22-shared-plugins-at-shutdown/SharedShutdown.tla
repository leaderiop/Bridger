--------------------------- MODULE SharedShutdown ---------------------------
(***************************************************************************)
(* A host closes while a shared front still has a request that it took. To *)
(* answer, it uses a plugin of a shop, and then another one of it that     *)
(* itself asks for the host, such as one with jobs. The host knows of none *)
(* of this. A request may never end by itself.                             *)
(* Rule is who stops when:                                                 *)
(*   "together"  all at the same time, as today                            *)
(*   "holders"   first all that ask for the host, as they may use anything *)
(*   "front"     the application removes the front, and closes the host    *)
(*               then, whether or not that was possible                    *)
(*   "must"      the same, and the host closes only if it was possible     *)
(*   "patient"   as "front", and the front waits for as long as it takes   *)
(***************************************************************************)
CONSTANTS Rule
Plugins == {"front", "orders", "jobs"}
Later == {"orders", "jobs"}

VARIABLES
  status,    \* plugin -> "active" | "stopping" | "gone"
  close,     \* "open" | "first" | "all" | "closed"
  request,   \* "none" | "taken" | "halfway" | "answered" | "failed" | "cut"
  refused,   \* the removal of the front was not possible, as a gate or the audit trail was against it
  late       \* the front has waited for the request for as long as it does
vars == <<status, close, request, refused, late>>

Init == status = [p \in Plugins |-> "active"] /\ close = "open" /\ request = "none" /\ refused = FALSE /\ late = FALSE
Stopping(ps) == [p \in Plugins |-> IF p \in ps /\ status[p] = "active" THEN "stopping" ELSE status[p]]
Busy == request \in {"taken", "halfway"}

Take == request = "none" /\ status["front"] = "active" /\ request' = "taken" /\ UNCHANGED <<status, close, refused, late>>
(* A use needs the plugin while it lasts, and a stop waits for it: so each is one step. *)
Use ==
  /\ Busy /\ UNCHANGED <<status, close, refused, late>>
  /\ LET needs == IF request = "taken" THEN "orders" ELSE "jobs"
     IN request' = IF status[needs] # "active" THEN "failed" ELSE IF request = "taken" THEN "halfway" ELSE "answered"

First == CASE Rule = "holders" -> {"front", "jobs"} [] OTHER -> {"front"}
Close ==
  /\ close = "open" /\ UNCHANGED <<request, late>>
  /\ \/ Rule = "together" /\ close' = "all" /\ status' = Stopping(Plugins) /\ UNCHANGED refused
     \/ Rule # "together" /\ close' = "first" /\ status' = Stopping(First) /\ UNCHANGED refused
     (* The host asks nobody about its own close, and a removal it does. *)
     \/ Rule \notin {"together", "holders"} /\ close' = "first" /\ refused' = TRUE /\ UNCHANGED status
FirstIsOver == IF refused THEN Rule # "must" ELSE \A p \in First : status[p] = "gone"
All == close = "first" /\ FirstIsOver /\ close' = "all" /\ status' = Stopping(Plugins) /\ UNCHANGED <<request, refused, late>>
Late == status["front"] = "stopping" /\ Busy /\ Rule # "patient" /\ ~late /\ late' = TRUE /\ UNCHANGED <<status, close, request, refused>>
Stop(p) ==
  /\ status[p] = "stopping" /\ (p = "front" => ~Busy \/ late)
  /\ status' = [status EXCEPT ![p] = "gone"] /\ request' = (IF p = "front" /\ Busy THEN "cut" ELSE request)
  /\ UNCHANGED <<close, refused, late>>
Over == close = "all" /\ (\A p \in Plugins : status[p] = "gone") /\ close' = "closed" /\ UNCHANGED <<status, request, refused, late>>

Next == Take \/ Use \/ Close \/ All \/ Late \/ Over \/ \E p \in Plugins : Stop(p)
Spec == Init /\ [][Next]_vars /\ WF_vars(All) /\ WF_vars(Late) /\ WF_vars(Over) /\ \A p \in Plugins : WF_vars(Stop(p))

(* What the front took gets its answer: it may only run out of time, or the order was refused. *)
Answered == request = "failed" => refused
(* Once it has begun, the close ends, whatever a request or a gate does. *)
Ends == close # "open" ~> close = "closed"
=============================================================================
