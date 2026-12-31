------------------------------- MODULE WayIn -------------------------------
(***************************************************************************)
(* One plugin comes into a host (packages/core/src/Installing.ts), while   *)
(* others take its name or let it go, open and retire the realm it is      *)
(* meant for, end the run that mounts it, and close the host. It is looked *)
(* at, its configuration is read without the lock, and it is looked at     *)
(* again in the step that brings it.                                       *)
(* `Installs` has a handle of one realm, `Mounts` only the name of one:    *)
(* `Lives` numbers the realms that have the name, one after another.       *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Installing.ts: placeOf, enter, install, mount, installation, mounting, check
   Realm.ts: realmNamed, whenOpen *)
EXTENDS Naturals
CONSTANTS Lives, Mutant

VARIABLES
  host,     \* "open" | "closing"
  realm,    \* life -> "none" | "open" | "retiring" | "gone"
  taken,    \* another plugin has the name there
  runs,     \* the run that mounts it is not over
  way,      \* "install" | "mount" | "mount at home": that one goes into the realm of its parent
  brings,   \* whether a configuration comes with it
  fits,     \* whether that fits. Nobody knows before it is read, and it stays like that
  step,     \* "new" | "reads" | "read" | "in" | "refused"
  known,    \* what the reading has said: "nothing" | "fits" | "misfit"
  why       \* why it was refused, or "none"
vars == <<host, realm, taken, runs, way, brings, fits, step, known, why>>
others == <<host, realm, taken, runs>>
given == <<way, brings, fits>>

Named == {n \in Lives : realm[n] \in {"open", "retiring"}}
(* The one that it is meant for: of a handle the first, of a name whichever has it now. *)
Meant == IF way = "install" THEN {1} \cap Named ELSE Named
(* The first reason why it cannot come now; its configuration is no part of that. *)
Wrong ==
  IF host # "open" THEN "host closed"
  ELSE IF way # "install" /\ ~runs THEN "parent over"
  ELSE IF Meant = {} THEN "unknown realm"
  ELSE IF way # "mount at home" /\ \E n \in Meant : realm[n] = "retiring" THEN "retiring"
  ELSE IF taken THEN "duplicate" ELSE "none"

Init ==
  /\ host = "open" /\ taken \in BOOLEAN /\ runs = TRUE
  /\ realm \in [Lives -> {"none", "open"}] /\ \A n \in Lives : n > 1 => realm[n] = "none"
  /\ way \in {"install", "mount", "mount at home"} /\ (way # "mount" => realm[1] = "open")
  /\ brings \in BOOLEAN /\ fits \in BOOLEAN /\ (~brings => fits)
  /\ step = "new" /\ known = "nothing" /\ why = "none"

Refuse(reason) == step' = "refused" /\ why' = reason /\ UNCHANGED known
(* Before it reads. Without a configuration there is nothing to read, and the look that counts is the only one. *)
Look ==
  /\ step = "new" /\ UNCHANGED <<others, given>>
  /\ IF ~brings THEN step' = "read" /\ UNCHANGED <<known, why>>
     ELSE IF Wrong = "none" THEN step' = "reads" /\ UNCHANGED <<known, why>>
     ELSE IF Mutant = "goes-on-unread" THEN step' = "read" /\ UNCHANGED <<known, why>>
     ELSE Refuse(Wrong)
Read ==
  /\ step = "reads" /\ UNCHANGED <<others, given>>
  /\ IF Mutant = "config-first" /\ ~fits THEN Refuse("config")
     ELSE step' = "read" /\ known' = (IF fits THEN "fits" ELSE "misfit") /\ UNCHANGED why
(* The step that has the lock. *)
Enter ==
  /\ step = "read" /\ UNCHANGED <<others, given>>
  /\ IF Wrong # "none" /\ Mutant # "one-look-in" THEN Refuse(Wrong)
     ELSE IF known = "misfit" THEN Refuse("config")
     ELSE step' = "in" /\ UNCHANGED <<known, why>>

(* ---- everybody else ---- *)
Same == UNCHANGED <<given, step, known, why>>
Close == host = "open" /\ host' = "closing" /\ UNCHANGED <<realm, taken, runs>> /\ Same
NameTaken == host = "open" /\ taken' = ~taken /\ UNCHANGED <<host, realm, runs>> /\ Same
ParentEnds == runs /\ runs' = FALSE /\ UNCHANGED <<host, realm, taken>> /\ Same
Open(n) == /\ host = "open" /\ realm[n] = "none" /\ (IF n = 1 THEN TRUE ELSE realm[n - 1] = "gone")
           /\ realm' = [realm EXCEPT ![n] = "open"] /\ taken' = FALSE /\ UNCHANGED <<host, runs>> /\ Same
Retire(n) == host = "open" /\ realm[n] = "open" /\ realm' = [realm EXCEPT ![n] = "retiring"] /\ UNCHANGED <<host, taken, runs>> /\ Same
(* Not while a plugin is in it, as its parent is that mounts at home. *)
Gone(n) == /\ host = "open" /\ realm[n] = "retiring" /\ ~taken /\ step # "in" /\ (way = "mount at home" => ~runs)
           /\ realm' = [realm EXCEPT ![n] = "gone"] /\ UNCHANGED <<host, taken, runs>> /\ Same

Next == Look \/ Read \/ Enter \/ Close \/ NameTaken \/ ParentEnds \/ \E n \in Lives : Open(n) \/ Retire(n) \/ Gone(n)
Spec == Init /\ [][Next]_vars /\ WF_vars(Look) /\ WF_vars(Read) /\ WF_vars(Enter)

(* What does not fit never comes in, whatever was in its way when it was looked at (BEH-BR-099). *)
OnlyFitting == step = "in" => fits
(* What comes in could, in that very step (BEH-BR-018, 121, 335). *)
OnlyWhenOpen == [][step # "in" /\ step' = "in" => Wrong = "none"]_vars
(* The reason that is told is the first one then, and the configuration is told only once nothing else is wrong. *)
ToldIsTrue == [][step # "refused" /\ step' = "refused" => IF why' = "config" THEN Wrong = "none" /\ ~fits ELSE why' = Wrong]_vars
Ends == <>(step \in {"in", "refused"})
=============================================================================
