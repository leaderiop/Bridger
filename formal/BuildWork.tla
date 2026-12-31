----------------------------- MODULE BuildWork -----------------------------
(***************************************************************************)
(* The jobs that a build begins with Plugin.Runtime.start, against what it *)
(* acquires (packages/core/src/internal/layerWork.ts, keepFinalizers.ts,   *)
(* PluginRuntime.ts). Effect closes the scope of a layer that fails inside *)
(* the build, before the host closes the activation.                       *)
(* A job may begin another one, and may use all that is held.              *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   internal/layerWork.ts: endingItsWork, joinsLayer
   internal/keepFinalizers.ts: keepFinalizers
   PluginRuntime.ts: besideUntilStop, start *)
EXTENDS Naturals, FiniteSets
CONSTANTS Jobs, Resources, Mutant

VARIABLES
  build,  \* "builds" | "failed" | "runs" | "closing" | "closed"
  held,   \* the resources that are acquired and not released
  got,    \* those that were ever acquired
  jobs,   \* those that run
  began,  \* those that ever began
  known,  \* those that the layer ends before it releases anything
  swept   \* whether the scope that closes has ended its jobs
vars == <<build, held, got, jobs, began, known, swept>>

Init == build = "builds" /\ held = {} /\ got = {} /\ jobs = {} /\ began = {} /\ known = {} /\ swept = FALSE

Acquire(r) == build = "builds" /\ r \notin got /\ got' = got \cup {r} /\ held' = held \cup {r} /\ UNCHANGED <<build, jobs, began, known, swept>>
(* By the build itself, or by a job that a build began; once it runs, by a method that somebody calls. *)
Start(j) ==
  /\ j \notin began /\ (build \in {"builds", "runs"} \/ (build = "failed" /\ ~swept /\ jobs # {}))
  /\ began' = began \cup {j} /\ jobs' = jobs \cup {j}
  /\ known' = IF build = "runs" \/ Mutant = "unknown-jobs" \/ (Mutant = "forgets-inner" /\ jobs # {}) THEN known ELSE known \cup {j}
  /\ UNCHANGED <<build, held, got, swept>>
JobEnds(j) == j \in jobs /\ jobs' = jobs \ {j} /\ known' = known \ {j} /\ UNCHANGED <<build, held, got, began, swept>>
(* It fails, takes too long or is interrupted. *)
Fail == build = "builds" /\ build' = "failed" /\ UNCHANGED <<held, got, jobs, began, known, swept>>
Built == build = "builds" /\ build' = "runs" /\ UNCHANGED <<held, got, jobs, began, known, swept>>
Close == build = "runs" /\ build' = "closing" /\ UNCHANGED <<held, got, jobs, began, known, swept>>
(* The finalizer that was added last runs first: of a layer that failed it ends the jobs it knows; of an activation, whose scope they run in, all. *)
Sweep ==
  /\ build \in {"failed", "closing"} /\ ~swept
  /\ LET ends == IF build = "failed" THEN jobs \cap known ELSE jobs
     IN jobs' = jobs \ ends /\ known' = known \ ends
  /\ swept' = TRUE /\ UNCHANGED <<build, held, got, began>>
Release(r) == build \in {"failed", "closing"} /\ swept /\ r \in held /\ held' = held \ {r} /\ UNCHANGED <<build, got, jobs, began, known, swept>>
(* The host closes the activation last, with whatever job is left in it. *)
Closed == build \in {"failed", "closing"} /\ swept /\ held = {} /\ build' = "closed" /\ jobs' = {} /\ known' = {} /\ UNCHANGED <<held, got, began, swept>>

Next == Fail \/ Built \/ Close \/ Sweep \/ Closed \/ (\E r \in Resources : Acquire(r) \/ Release(r)) \/ (\E j \in Jobs : Start(j) \/ JobEnds(j))
Spec == Init /\ [][Next]_vars /\ WF_vars(Sweep) /\ WF_vars(Closed) /\ \A r \in Resources : WF_vars(Release(r))

(* No job runs on after something that was acquired before it ended is gone (BEH-BR-090). *)
JobsHaveWhatTheyUse == jobs # {} => held = got
FailedBuildCloses == build = "failed" ~> build = "closed"
=============================================================================
