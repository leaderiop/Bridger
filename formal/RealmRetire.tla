---------------------------- MODULE RealmRetire ----------------------------
(***************************************************************************)
(* Calls that retire one realm while others install into it, mount there,  *)
(* use it and open it again, and while the host closes (packages/core/src: *)
(* `retire` and `open` in Realms.ts; `install`, and the `mount` of a      *)
(* child, in Installing.ts; `standing` and `whenOpen` in Realm.ts;         *)
(* `shutdown` in Close.ts).                                                *)
(* A name can be opened again once its realm is gone: `Lives` numbers the  *)
(* realms that have it, one after another. A handle is for one of them.    *)
(* Mutant leaves out one guard; "none" is what the code does.              *)
(***************************************************************************)
(* Code in packages/core/src, as scripts/check-formal-drift.ts reads it:
   Realms.ts: open, retire
   Realm.ts: realmNamed, isDefined, isOpen, standing, whenOpen, admitting
   Host.ts: installs
   Children.ts: mount
   Installing.ts: placeOf, enter, check, install, mount, installation, mounting
   Close.ts: shutdown *)
EXTENDS Naturals, FiniteSets
CONSTANTS
  Lives,       \* 1..n
  Tops,        \* the plugins that `install` and lists bring
  Parent,      \* [Kids -> Tops]: the children that a plugin of the realm mounts there
  Foreign,     \* the children that a plugin of another realm mounts there
  Retirers,
  Refusers,    \* those of the Retirers whose call takes the realm only when it is empty: `plugins: "refuse"`
  Installers, Mutant, None

Kids == DOMAIN Parent
MountedByA == [k \in {"k"} |-> "a"]                                \* `Parent` in retire.cfg
Plugins == Tops \cup Kids \cup Foreign

VARIABLES
  host,     \* "open" | "closing" | "closed": from then on nothing is told any more
  realm,    \* life -> "none" | "open" | "retiring" | "gone"
  in,       \* life -> the plugins that are installed in it
  used,     \* those of the realm that has the name now which code from outside uses
  retire,   \* call -> "idle" | "asked" | "begun" | "removes" | the outcome: "done" | "in use" | "refused" | "unknown" | "host closed"
  of,       \* call -> the life that its handle is for
  holds,    \* call -> the plugins that its caller uses until the call has ended
  todo,     \* call -> those that it still has to remove
  failed,   \* call -> those that it could not
  install,  \* installer -> "idle" | "looked" | "over"
  what,     \* installer -> the plugin
  into      \* installer -> the life that its handle is for
vars == <<host, realm, in, used, retire, of, holds, todo, failed, install, what, into>>
retires == <<retire, of, holds, todo, failed>>
installs == <<install, what, into>>

Over == {"done", "in use", "refused", "unknown", "host closed"}
Named == {n \in Lives : realm[n] \in {"open", "retiring"}}
Kin(p) == {p} \cup {k \in Kids : Parent[k] = p}                   \* what closes with it
Leaves(n, p) == in' = [in EXCEPT ![n] = @ \ Kin(p)]
HeldBy(c, n) == IF retire[c] \notin {"idle"} \cup Over /\ of[c] = n THEN holds[c] ELSE {}
InUse(n, p) == Kin(p) \cap (used \cup UNION {HeldBy(c, n) : c \in Retirers}) # {}
Draining(n) == UNION {IF retire[c] = "removes" /\ of[c] = n THEN todo[c] ELSE {} : c \in Retirers}

Init ==
  /\ host = "open"
  /\ realm = [n \in Lives |-> IF n = 1 THEN "open" ELSE "none"] /\ in = [n \in Lives |-> {}] /\ used = {}
  /\ retire = [c \in Retirers |-> "idle"] /\ of = [c \in Retirers |-> 1] /\ holds = [c \in Retirers |-> {}]
  /\ todo = [c \in Retirers |-> {}] /\ failed = [c \in Retirers |-> {}]
  /\ install = [i \in Installers |-> "idle"] /\ what = [i \in Installers |-> None] /\ into = [i \in Installers |-> 1]

(* ---- `retire` ---- *)
Ask(c) ==
  /\ host = "open" /\ retire[c] = "idle"
  /\ \E n \in Named : \E held \in SUBSET in[n] :
       /\ Cardinality(held) <= 1 /\ held \cap UNION {Kin(p) : p \in Draining(n)} = {}
       /\ of' = [of EXCEPT ![c] = n] /\ holds' = [holds EXCEPT ![c] = held]
  /\ retire' = [retire EXCEPT ![c] = "asked"]
  /\ UNCHANGED <<host, realm, in, used, todo, failed, installs>>

Found(n) == in[n] \cap Tops                                       \* children go with their parents
InTheWay(c) == \E p \in in[of[c]] : Kin(p) \cap holds[c] # {}     \* `holdsUp("stop")` of Reentrancy.ts
(* The commit that closes the realm to anything new. The approval and the record of the request come before it, so the host may have closed. *)
Begin(c) ==
  /\ retire[c] = "asked" /\ c \notin Refusers
  /\ IF host # "open" /\ Mutant # "late-begin" THEN retire' = [retire EXCEPT ![c] = "host closed"] /\ UNCHANGED <<realm, todo>>
     ELSE IF realm[of[c]] = "gone" THEN retire' = [retire EXCEPT ![c] = "unknown"] /\ UNCHANGED <<realm, todo>>
     ELSE IF InTheWay(c) /\ Mutant # "unseen-caller" THEN retire' = [retire EXCEPT ![c] = "refused"] /\ UNCHANGED <<realm, todo>>
     ELSE /\ retire' = [retire EXCEPT ![c] = "begun"]
          /\ realm' = [realm EXCEPT ![of[c]] = IF Mutant = "early-find" THEN @ ELSE "retiring"]
          /\ todo' = [todo EXCEPT ![c] = Found(of[c])]
  /\ UNCHANGED <<host, in, used, of, holds, failed, installs>>
(* With `plugins: "refuse"`: in one step, and nothing is done to a realm with a plugin in it. *)
TakeEmpty(c) ==
  /\ retire[c] = "asked" /\ c \in Refusers
  /\ LET n == of[c] IN
     IF host # "open" THEN retire' = [retire EXCEPT ![c] = "host closed"] /\ UNCHANGED realm
     ELSE IF realm[n] = "gone" THEN retire' = [retire EXCEPT ![c] = "unknown"] /\ UNCHANGED realm
     ELSE IF in[n] # {} /\ Mutant # "takes-full" THEN retire' = [retire EXCEPT ![c] = "in use"] /\ realm' = [realm EXCEPT ![n] = IF Mutant = "marks-refused" THEN "retiring" ELSE @]
     ELSE retire' = [retire EXCEPT ![c] = "done"] /\ realm' = [realm EXCEPT ![n] = "gone"]
  /\ UNCHANGED <<host, in, used, of, holds, todo, failed, installs>>
(* What there is to remove is read after that commit, not in it. *)
Find(c) ==
  /\ retire[c] = "begun" /\ retire' = [retire EXCEPT ![c] = "removes"]
  /\ IF Mutant = "early-find" THEN realm' = [realm EXCEPT ![of[c]] = IF @ = "open" /\ host = "open" THEN "retiring" ELSE @] /\ UNCHANGED todo
     ELSE todo' = [todo EXCEPT ![c] = Found(of[c])] /\ UNCHANGED realm
  /\ UNCHANGED <<host, in, used, of, holds, failed, installs>>
(* `remove` of one of them: closed, or gone by now, or refused because of the caller. Of a closing host it may end later than it does in the code: only once the close has taken the plugin. *)
Remove(c) ==
  /\ retire[c] = "removes"
  /\ \E p \in todo[c] :
       /\ todo' = [todo EXCEPT ![c] = @ \ {p}]
       /\ \/ p \in in[of[c]] /\ ~InUse(of[c], p) /\ Leaves(of[c], p) /\ UNCHANGED failed
          \/ p \notin in[of[c]] /\ UNCHANGED <<in, failed>>
          \/ p \in in[of[c]] /\ Kin(p) \cap holds[c] # {} /\ failed' = [failed EXCEPT ![c] = @ \cup {p}] /\ UNCHANGED in
  /\ UNCHANGED <<host, realm, used, retire, of, holds, installs>>
(* The limit of the call has passed. It never has to: `drain` may be "forever". *)
TimesOut(c) ==
  /\ retire[c] = "removes"
  /\ \E p \in todo[c] : /\ p \in in[of[c]] /\ InUse(of[c], p)
                        /\ todo' = [todo EXCEPT ![c] = @ \ {p}] /\ failed' = [failed EXCEPT ![c] = @ \cup {p}]
  /\ UNCHANGED <<host, realm, in, used, retire, of, holds, installs>>
End(c) ==
  /\ retire[c] = "removes" /\ todo[c] = {}
  /\ LET n == of[c] IN
     IF host # "open" /\ Mutant # "late-end" THEN retire' = [retire EXCEPT ![c] = "host closed"] /\ UNCHANGED realm
     ELSE IF realm[n] = "gone" THEN retire' = [retire EXCEPT ![c] = "unknown"] /\ UNCHANGED realm
     ELSE IF in[n] # {} /\ Mutant # "blind-end" THEN retire' = [retire EXCEPT ![c] = "in use"] /\ realm' = [realm EXCEPT ![n] = IF Mutant = "reopens" THEN "open" ELSE @]
     ELSE retire' = [retire EXCEPT ![c] = "done"] /\ realm' = [realm EXCEPT ![n] = "gone"]
  /\ UNCHANGED <<host, in, used, of, holds, todo, failed, installs>>

(* ---- everybody else ---- *)
(* `open`: a realm that is there and open is only given again. *)
Open(n) ==
  /\ host = "open" /\ realm[n] = "none" /\ n > 1 /\ realm[n - 1] = "gone"
  /\ realm' = [realm EXCEPT ![n] = "open"] /\ used' = {}
  /\ UNCHANGED <<host, in, retires, installs>>
(* `install`, also as a change of a list, or of one that is taken back. It looks, may be asked for approval, and looks again in its commit. *)
Look(i) ==
  /\ host = "open" /\ install[i] = "idle"
  /\ \E n \in Named : \E p \in Tops : /\ realm[n] = "open" /\ p \notin in[n]
                                      /\ what' = [what EXCEPT ![i] = p] /\ into' = [into EXCEPT ![i] = n]
  /\ install' = [install EXCEPT ![i] = "looked"]
  /\ UNCHANGED <<host, realm, in, used, retires>>
Enter(i) ==
  /\ install[i] = "looked" /\ install' = [install EXCEPT ![i] = "over"]
  /\ LET n == IF Mutant = "by-name" /\ Named # {} THEN CHOOSE x \in Named : TRUE ELSE into[i]
         admitted == host = "open" /\ (realm[n] = "open" \/ (Mutant = "one-look" /\ realm[n] = "retiring"))
     IN in' = IF admitted THEN [in EXCEPT ![n] = @ \cup {what[i]}] ELSE in
  /\ UNCHANGED <<host, realm, used, retires, what, into>>
(* A plugin of the realm may still mount a child there, which goes with it. *)
Mount(n) ==
  /\ \/ \E k \in Kids : Parent[k] \in in[n] /\ in' = [in EXCEPT ![n] = @ \cup {k}]
     \/ \E f \in Foreign : (realm[n] = "open" \/ Mutant = "from-outside") /\ in' = [in EXCEPT ![n] = @ \cup {f}]
  /\ host = "open" /\ n \in Named /\ UNCHANGED <<host, realm, used, retires, installs>>
(* Somebody else removes a plugin, or its parent unmounts it. *)
RemovedElsewhere(n) ==
  /\ n \in Named /\ \E p \in in[n] : ~InUse(n, p) /\ Leaves(n, p)
  /\ UNCHANGED <<host, realm, used, retires, installs>>
Use(n) ==
  /\ n \in Named /\ \E p \in in[n] \ used : (p \notin UNION {Kin(q) : q \in Draining(n)} \/ Mutant = "still-lent") /\ used' = used \cup {p}
  /\ UNCHANGED <<host, realm, in, retires, installs>>
LetGo(p) == p \in used /\ used' = used \ {p} /\ UNCHANGED <<host, realm, in, retires, installs>>

(* ---- the close of the host ---- *)
(* It begins at any time and stops the plugins of every realm. Whoever still uses one at its limit loses it. *)
BeginClose == host = "open" /\ host' = "closing" /\ UNCHANGED <<realm, in, used, retires, installs>>
CloseDown(n) ==
  /\ host = "closing" /\ \E p \in in[n] : (~InUse(n, p) \/ Mutant # "no-limit") /\ Leaves(n, p) /\ used' = used \ Kin(p)
  /\ UNCHANGED <<host, realm, retires, installs>>
EndClose == host = "closing" /\ (\A n \in Lives : in[n] = {}) /\ host' = "closed" /\ UNCHANGED <<realm, in, used, retires, installs>>

Step(c) == Begin(c) \/ TakeEmpty(c) \/ Find(c) \/ Remove(c) \/ End(c)
CloseStep == EndClose \/ \E n \in Lives : CloseDown(n)
Next ==
  \/ \E c \in Retirers : Ask(c) \/ Step(c) \/ TimesOut(c)
  \/ \E i \in Installers : Look(i) \/ Enter(i)
  \/ \E n \in Lives : Open(n) \/ Mount(n) \/ RemovedElsewhere(n) \/ Use(n)
  \/ \E p \in Plugins : LetGo(p)
  \/ BeginClose \/ CloseStep
Live == (\A c \in Retirers : WF_vars(Step(c))) /\ WF_vars(CloseStep)
(* Whoever uses a plugin lets it go at some time. No limit has to pass for a call to end. *)
Spec == Init /\ [][Next]_vars /\ Live /\ (\A p \in Plugins : WF_vars(LetGo(p)))
(* Nobody has to let anything go, as a holder that never ends does not. *)
HeldForEver == Init /\ [][Next]_vars /\ Live

(* From when `retire` has begun nothing comes in but what a plugin of the realm mounts (BEH-BR-335). *)
NothingNew == [][\A n \in Lives : realm[n] \in {"retiring", "gone"} => \A p \in in'[n] \ in[n] : p \in Kids /\ Parent[p] \in in[n]]_vars
NeverOpensAgain == [][\A n \in Lives : (realm[n] = "retiring" => realm'[n] # "open") /\ (realm[n] = "gone" => realm'[n] = "gone")]_vars
(* A call that is to refuse leaves a realm with a plugin in it as it is. *)
RefusedStays == [][\A c \in Refusers : retire[c] = "asked" /\ retire'[c] = "in use" => UNCHANGED <<realm, in>>]_vars
(* A realm goes only when it is empty (INV-BR-044). *)
GoneIsEmpty == \A n \in Lives : realm[n] = "gone" => in[n] = {}
(* A call that could remove all that it found fails only for what is not its to remove. So calling it again gets there. *)
NothingMissed == [][\A c \in Retirers : retire[c] = "removes" /\ retire'[c] = "in use" /\ failed[c] = {} => in[of[c]] \cap Foreign # {}]_vars
(* A caller that is in its own way hears of it before anything has begun. *)
CallerSeenFirst == \A c \in Retirers : \A p \in failed[c] : Kin(p) \cap holds[c] = {}
(* Whoever has the handle of a realm that is gone does nothing to the next one of that name. *)
OwnRealmOnly == [][\A i \in Installers : install[i] = "looked" /\ install'[i] = "over" => \A n \in Lives \ {into[i]} : in'[n] = in[n]]_vars
(* Nothing changes any more once the host has closed: what tells of it has ended (BEH-BR-107). *)
ClosedStays == [][host = "closed" => UNCHANGED <<host, realm, in>>]_vars
RetiresEnd == \A c \in Retirers : retire[c] = "asked" ~> retire[c] \in Over
(* A host that closes ends every call, whoever still uses what. A realm that it leaves "retiring" is one that nobody waits for. *)
ClosingEnds == \A c \in Retirers : (host # "open" /\ retire[c] # "idle") ~> retire[c] \in Over
=============================================================================
