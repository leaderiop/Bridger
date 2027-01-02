#!/usr/bin/env bash
# Checks the models with TLC, and that each guard that is left out of one breaks the property that needs it.
#   bash formal/check.sh [stop-protocol | smaller]        Needs Java 11 or later. The first run downloads TLC.
# With no part it checks both. CI gives each a machine of its own.
set -u
part="${1:-all}"
case "$part" in all | stop-protocol | smaller) ;; *) echo "formal: there is no part '$part': stop-protocol or smaller"; exit 2 ;; esac
has() { [ "$part" = all ] || [ "$part" = "$1" ]; }
cd "$(dirname "$0")" || exit 1
version=1.7.4 sum=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88
cache=../node_modules/.cache/tla jar=$cache/tla2tools-$version.jar
out="$(mktemp -d)"
trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$out"' EXIT

java -version >/dev/null 2>&1 || { echo "formal: Java 11 or later is needed"; exit 1; }
if [ ! -f "$jar" ]; then
  mkdir -p "$cache"
  curl -fsSL --retry 3 -o "$out/jar" "https://github.com/tlaplus/tlaplus/releases/download/v$version/tla2tools.jar" && mv "$out/jar" "$jar" || { echo "formal: TLC could not be downloaded"; exit 1; }
fi
actual="$( (sha256sum "$jar" 2>/dev/null || shasum -a 256 "$jar") | cut -d' ' -f1)"
[ "$actual" = "$sum" ] || { echo "formal: $jar is not TLC $version: its SHA-256 is $actual"; exit 1; }

cores="$(getconf _NPROCESSORS_ONLN)"
# Three large cases run at once.
workers=$((cores / 3)); [ "$workers" -gt 0 ] || workers=1
module=StopProtocolBounds
tlc() { # <name> <config> <workers> [option ...], of $module
  local name=$1 config=$2 n=$3; shift 3
  # TLC unpacks its own modules there: two that share it can read each other's half-written files.
  mkdir "$out/$name.tmp"
  java -Xmx3g -XX:+UseParallelGC -Djava.io.tmpdir="$out/$name.tmp" -cp "$jar" tlc2.TLC -workers "$n" -metadir "$out/$name.states" -config "$config" "$@" "$module" >"$out/$name.log" 2>&1
}
fail=0
bad() { echo "FAIL $1: $2"; tail -n 150 "$out/$1.log"; fail=$((fail + 1)); }
passes() {
  if grep -q "No error has been found" "$out/$1.log"; then echo "ok   $1: $(grep -E '^[0-9]+ states generated, .* 0 states left' "$out/$1.log")"; else bad "$1" "TLC did not pass it"; fi
}
breaks() { # <mutant> <what TLC has to say>
  if grep -q "$2" "$out/$1.log"; then echo "ok   without its guard, $1: $2"; else bad "$1" "expected '$2'"; fi
}
mutant() { sed "s/Mutant = \"none\"/Mutant = \"$1\"/" "$2" >"$out/$1.cfg"; }

if has stop-protocol; then
  ( tlc chain chain.cfg "$workers"; tlc nested nested.cfg "$workers" ) &
  ( tlc diamond diamond.cfg "$workers"; tlc family-deaths family-deaths.cfg "$workers" -coverage 1; tlc used used.cfg "$workers" -coverage 1 ) &
  ( tlc liveness liveness.cfg "$workers"; tlc family family.cfg "$workers"; tlc family-liveness family-liveness.cfg "$workers"; tlc deaths deaths.cfg "$workers"; tlc deaths-liveness deaths-liveness.cfg "$workers" ) &
  tlc pair pair.cfg 1 &
  # Small, so they take one core.
  (
    for m in no-leases no-dependents early-release blind-give-up; do mutant "$m" pair.cfg; tlc "$m" "$out/$m.cfg" 1; done
    for m in no-clear no-drop no-fate no-building-parent; do mutant "$m" family.cfg; tlc "$m" "$out/$m.cfg" 1; done
    mutant alone-at-once deaths.cfg; tlc alone-at-once "$out/alone-at-once.cfg" 1
    mutant orphans family-deaths.cfg; tlc orphans "$out/orphans.cfg" 1
    # TLC does not name the temporal property that fails, so these two are asked alone.
    mutant no-take-along liveness.cfg
    sed -i.bak -e 's/MaxRuns = 2/MaxRuns = 1/' -e 's/^PROPERTIES.*/PROPERTIES EndingEnds/' "$out/no-take-along.cfg"
    tlc no-take-along "$out/no-take-along.cfg" 1
    mutant unattended deaths-liveness.cfg
    sed -i.bak 's/^PROPERTIES.*/PROPERTIES RemovalsEnd/' "$out/unattended.cfg"
    tlc unattended "$out/unattended.cfg" 1
    tlc endless endless.cfg 1; mutant patient-revoke endless.cfg; tlc patient-revoke "$out/patient-revoke.cfg" 1
  ) &
fi
if has smaller; then
  (
    module=ListTurns; tlc turns-two turns-two.cfg 1 -coverage 1
    # Two callers and one plugin are enough for these.
    for m in blind-queue blind-to-stop no-refusal no-look-ahead waits-for-own; do mutant "$m" turns.cfg; sed -i.bak 's/c1, c2, c3/c1, c2/' "$out/$m.cfg"; tlc "$m" "$out/$m.cfg" 1; done
    mutant no-proof turns-two.cfg; sed -i.bak 's/^PROPERTIES.*/PROPERTIES ForGoodLast/' "$out/no-proof.cfg"; tlc no-proof "$out/no-proof.cfg" 1
    mutant blind-proof turns-two.cfg; tlc blind-proof "$out/blind-proof.cfg" 1
    mutant first-stuck turns-two.cfg; sed -i.bak 's/^PROPERTIES.*/PROPERTIES ToldAtRest/' "$out/first-stuck.cfg"; tlc first-stuck "$out/first-stuck.cfg" 1
    # No mutant: the code does this.
    sed -e 's/^INVARIANTS.*/INVARIANTS NoListInCircle/' -e '/^PROPERTIES/d' turns-two.cfg >"$out/circle.cfg"; tlc circle "$out/circle.cfg" 1
  ) &
  ( module=ListTurns; tlc turns turns.cfg 1 ) &
  ( module=ListTurns; tlc turns-limited turns-limited.cfg 1 -coverage 1 ) &
  (
    module=BuildWork; tlc build-work build-work.cfg 1 -coverage 1
    for m in unknown-jobs forgets-inner; do mutant "$m" build-work.cfg; tlc "$m" "$out/$m.cfg" 1; done
    module=RealmRetire; tlc retire retire.cfg 1 -coverage 1; tlc retire-closing retire-closing.cfg 1
    # Both calls remove the plugins.
    sed 's/Refusers = {c2}/Refusers = {}/' retire.cfg >"$out/retire-two.cfg"; tlc retire-two "$out/retire-two.cfg" 1
    for m in one-look from-outside early-find unseen-caller blind-end by-name reopens still-lent late-begin late-end takes-full marks-refused; do mutant "$m" retire.cfg; tlc "$m" "$out/$m.cfg" 1; done
    mutant no-limit retire-closing.cfg; tlc no-limit "$out/no-limit.cfg" 1
    module=WayIn; tlc way-in way-in.cfg 1 -coverage 1
    for m in goes-on-unread one-look-in config-first; do mutant "$m" way-in.cfg; tlc "$m" "$out/$m.cfg" 1; done
  ) &
  (
    module=OwnWait; tlc own-wait own-wait.cfg 1 -coverage 1; tlc own-wait-four own-wait-four.cfg 1
    for m in stop-asks-closes stop-asks-removal stop-asks-rest removal-asks-closes removal-asks-stop removal-asks-rest rest-asks-closes rest-asks-stop rest-asks-removal steps-only no-cleanup no-clearing stale drain-as-close; do mutant "$m" own-wait.cfg; tlc "$m" "$out/$m.cfg" 1; done
    mutant no-end own-wait-four.cfg; tlc no-end "$out/no-end.cfg" 1
  ) &
  (
    module=PortCall; tlc port-call port-call.cfg 1 -coverage 1
    for m in late-counts defect-passes hasty stale-yes; do mutant "$m" port-call.cfg; tlc "$m" "$out/$m.cfg" 1; done
    # Each asked alone, as TLC does not name the one that fails.
    while read -r m property; do
      mutant "$m" port-call.cfg
      sed -i.bak "s/^PROPERTIES.*/PROPERTIES $property/" "$out/$m.cfg"
      tlc "$m" "$out/$m.cfg" 1
    done <<< $'no-port-limit EndsInTime\nawaits-port EndsInTime\ndeaf LeavingEnds\nclose-unseen CloseEnds\nleaves-port PortsStop'
    module=MemberCall; tlc member-call member-call.cfg 1 -coverage 1; tlc member-again member-again.cfg 1
    for m in separate for-ever keeps-it lays-next blames-removed lets-go-early stream-unguarded; do mutant "$m" member-again.cfg; tlc "$m" "$out/$m.cfg" 1; done
    module=PlanRestart; tlc plan-restart plan-restart.cfg 1 -coverage 1
    for m in forgets-run asks-now-only looks-twice trusts-version one-run-only; do mutant "$m" plan-restart.cfg; tlc "$m" "$out/$m.cfg" 1; done
    module=LostDefect; tlc lost-defect lost-defect.cfg 1 -coverage 1
    for m in only-awaited told-from-outside drops-inner drops-for-gone blames-behind; do mutant "$m" lost-defect.cfg; tlc "$m" "$out/$m.cfg" 1; done
    module=LateWarning; tlc late-plugins late-plugins.cfg 1 -coverage 1; tlc late-realms late-realms.cfg 1 -coverage 1
    for m in by-state by-id left-behind no-second-look each-stay stopping-too first-only outlives; do mutant "$m" late-plugins.cfg; tlc "$m" "$out/$m.cfg" 1; done
    for m in no-realm-check realm-by-name while-closing host-only; do mutant "$m" late-realms.cfg; tlc "$m" "$out/$m.cfg" 1; done
    module=Aftermath; tlc aftermath aftermath.cfg 1 -coverage 1; tlc aftermath-held aftermath-held.cfg 1
    for m in early-read one-step-lost any-stop-returns unseen-install early-revival no-revival late-look; do mutant "$m" aftermath.cfg; tlc "$m" "$out/$m.cfg" 1; done
    for m in stops-at-stuck waits-for-caller; do mutant "$m" aftermath-held.cfg; tlc "$m" "$out/$m.cfg" 1; done
    module=WaitFor; tlc wait-for wait-for.cfg 1 -coverage 1; tlc wait-for-time wait-for-time.cfg 1
    for m in begins-again old-answer asks-anyhow; do mutant "$m" wait-for.cfg; tlc "$m" "$out/$m.cfg" 1; done
    # Each asked alone, as TLC does not name the one that fails.
    while read -r m property; do
      mutant "$m" wait-for.cfg; sed -i.bak "s/^PROPERTIES.*/PROPERTIES $property/" "$out/$m.cfg"; tlc "$m" "$out/$m.cfg" 1
    done <<< $'first-missed HopelessEnds\nblind-to-holds HopelessEnds\nonly-news HopelessEnds'
    mutant new-time wait-for-time.cfg; tlc new-time "$out/new-time.cfg" 1
    module=Aftermath
    # It breaks two of them, and TLC names the first that it finds.
    mutant names-apart aftermath.cfg; sed -i.bak 's/^PROPERTIES.*/PROPERTIES NobodyMissed/' "$out/names-apart.cfg"
    tlc names-apart "$out/names-apart.cfg" 1
  ) &
  (
    module=Wanted; tlc wanted wanted.cfg 1 -coverage 1
    for m in names-only unawaited-dependents judges-all held-dependents refused-is-off no-lazy no-off no-removed; do mutant "$m" wanted.cfg; tlc "$m" "$out/$m.cfg" 1; done
    # Other models have mutants of these names.
    for m in late-look stops-at-stuck waits-for-caller; do sed "s/Mutant = \"none\"/Mutant = \"$m\"/" wanted.cfg >"$out/wanted-$m.cfg"; tlc "wanted-$m" "$out/wanted-$m.cfg" 1; done
  ) &
  (
    module=RealmFamily; tlc realm-family realm-family.cfg 1 -coverage 1; tlc realm-family-forever realm-family-forever.cfg 1
    for m in one-each blind-idle revokes deaf-close late-create tries-again; do mutant "$m" realm-family.cfg; tlc "$m" "$out/$m.cfg" 1; done
    mutant other-list realm-family.cfg; sed -i.bak 's/^PROPERTIES.*/PROPERTIES UsesEnd/' "$out/other-list.cfg"; tlc other-list "$out/other-list.cfg" 1
    mutant waits-for-own-eviction realm-family-forever.cfg; sed -i.bak 's/^PROPERTIES.*/PROPERTIES InsideEnds/' "$out/waits-for-own-eviction.cfg"; tlc waits-for-own-eviction "$out/waits-for-own-eviction.cfg" 1
  ) &
  (
    module=Handoff; tlc handoff handoff.cfg 1; tlc handoff-back handoff-back.cfg 1 -coverage 1
    for m in stale-import late-call patient silent keeps two-owners forgets cold-later cold-exports quiet-cold; do mutant "$m" handoff.cfg; tlc "$m" "$out/$m.cfg" 1; done
    for m in new-alone beside unswept; do mutant "$m" handoff-back.cfg; tlc "$m" "$out/$m.cfg" 1; done
  ) &
  (
    module=DispatchWait; tlc dispatch-wait dispatch-wait.cfg 1 -coverage 1
    for m in forgets-at-close misses-all skips-the-stopped wakes-nobody; do mutant "$m" dispatch-wait.cfg; tlc "$m" "$out/$m.cfg" 1; done
    # Other models have mutants of these names.
    for m in one-look waits-for-own; do sed "s/Mutant = \"none\"/Mutant = \"$m\"/" dispatch-wait.cfg >"$out/dispatch-$m.cfg"; done
    tlc dispatch-one-look "$out/dispatch-one-look.cfg" 1
    # Each asked alone, as TLC does not name the one that fails.
    sed -i.bak 's/^PROPERTIES.*/PROPERTIES Ends/' "$out/dispatch-waits-for-own.cfg"; tlc dispatch-waits-for-own "$out/dispatch-waits-for-own.cfg" 1
    mutant wakes-for-ever dispatch-wait.cfg; sed -i.bak 's/^PROPERTIES.*/PROPERTIES Ends/' "$out/wakes-for-ever.cfg"; tlc wakes-for-ever "$out/wakes-for-ever.cfg" 1
    module=ListRealm; tlc list-realm list-realm.cfg 1 -coverage 1
    for m in installs-by-name undoes-by-name stuck-by-name; do mutant "$m" list-realm.cfg; tlc "$m" "$out/$m.cfg" 1; done
    mutant waits-by-name list-realm.cfg; sed -i.bak 's/^PROPERTIES.*/PROPERTIES CallEnds/' "$out/waits-by-name.cfg"; tlc waits-by-name "$out/waits-by-name.cfg" 1
  ) &
fi
wait

# The actions that a case never takes. TLC also tells while it runs, when much has not happened yet: only what it says last counts.
idle() { awk '/^<[A-Za-z]+ line .*>: [0-9]+:[0-9]+$/ { last[$1] = $NF } END { for (name in last) if (last[name] == "0:0") print name }' "$out/$1.log" | sort; }
if has stop-protocol; then
  for case in pair chain diamond liveness family used nested family-liveness deaths family-deaths deaths-liveness endless; do passes "$case"; done
  # An action has to happen in one of the two that count them.
  never="$(comm -12 <(idle used) <(idle family-deaths))"
  for case in used family-deaths; do grep -qE '^<Take line .*>: [0-9]+:[1-9]' "$out/$case.log" || bad "$case" "TLC did not say which actions were taken"; done
  [ -z "$never" ] || bad used "actions that never happen: $never"
  breaks no-leases "Invariant NoCloseUnderLease is violated"
  breaks early-release "Invariant NoCloseUnderLease is violated"
  breaks no-dependents "Invariant DependentsCloseFirst is violated"
  breaks blind-give-up "Action property FinalStaysFinal is violated"
  breaks no-clear "Invariant DependentsCloseFirst is violated"
  breaks no-drop "Invariant ChildrenGoFirst is violated"
  breaks no-fate "Invariant ChildrenGoFirst is violated"
  breaks no-building-parent "Invariant ParkedHasCause is violated"
  breaks alone-at-once "Invariant DependentsCloseFirst is violated"
  breaks orphans "Invariant ChildrenGoFirst is violated"
  breaks unattended "Temporal properties were violated"
  breaks no-take-along "Temporal properties were violated"
  breaks patient-revoke "Temporal properties were violated"
fi
if has smaller; then
  for case in turns turns-two turns-limited build-work retire retire-closing retire-two port-call member-call member-again lost-defect plan-restart late-plugins late-realms aftermath aftermath-held own-wait own-wait-four wait-for wait-for-time way-in wanted dispatch-wait list-realm realm-family realm-family-forever handoff handoff-back; do passes "$case"; done
  never="$(comm -12 <(idle turns-two) <(idle turns-limited))"
  [ -z "$never" ] || bad turns-two "actions that never happen: $never"
  for case in build-work retire port-call member-call lost-defect plan-restart late-plugins late-realms aftermath own-wait wait-for way-in wanted dispatch-wait list-realm realm-family handoff-back; do [ -z "$(idle "$case")" ] || bad "$case" "actions that never happen: $(idle "$case")"; done
  for m in blind-queue blind-to-stop; do breaks "$m" "Temporal properties were violated"; done
  breaks no-refusal "Temporal properties were violated"
  breaks no-look-ahead "Invariant WholeSeesItself is violated"
  breaks one-each "Invariant OneCreation is violated"
  for m in stale-import late-call; do breaks "$m" "Invariant NotDiscarded is violated"; done
  for m in patient beside unswept; do breaks "$m" "Invariant OnlyOnTheWay is violated"; done
  breaks new-alone "Action property ComesBack is violated"
  breaks cold-later "Invariant ColdIsCold is violated"
  breaks cold-exports "Action property ColdExportsNothing is violated"
  for m in silent keeps two-owners quiet-cold; do breaks "$m" "Invariant OneOutcome is violated"; done
  breaks forgets "Action property RestartKeeps is violated"
  breaks blind-idle "Action property IdleIsUnused is violated"
  breaks revokes "Invariant NeverForced is violated"
  breaks deaf-close "Invariant NothingLeft is violated"
  breaks late-create "Invariant NothingLeft is violated"
  breaks tries-again "Action property RefusedStays is violated"
  breaks other-list "Temporal properties were violated"
  breaks waits-for-own-eviction "Temporal properties were violated"
  breaks waits-for-own "Temporal properties were violated"
  breaks first-stuck "Action property ToldAtRest is violated"
  breaks no-proof "Action property ForGoodLast is violated"
  breaks blind-proof "Temporal properties were violated"
  if grep -q "Invariant NoListInCircle is violated" "$out/circle.log"; then echo "ok   circle: callers can wait for each other when a drain has no limit"; else bad circle "TLC should have found one: README.md says so"; fi
  breaks unknown-jobs "Invariant JobsHaveWhatTheyUse is violated"
  breaks forgets-inner "Invariant JobsHaveWhatTheyUse is violated"
  breaks one-look "Action property NothingNew is violated"
  breaks from-outside "Action property NothingNew is violated"
  breaks early-find "Action property NothingMissed is violated"
  breaks unseen-caller "Invariant CallerSeenFirst is violated"
  breaks blind-end "Invariant GoneIsEmpty is violated"
  breaks by-name "Action property OwnRealmOnly is violated"
  breaks takes-full "Invariant GoneIsEmpty is violated"
  breaks marks-refused "Action property RefusedStays is violated"
  breaks reopens "Action property NeverOpensAgain is violated"
  breaks still-lent "Temporal properties were violated"
  breaks late-begin "Action property ClosedStays is violated"
  breaks late-end "Action property ClosedStays is violated"
  breaks no-limit "Temporal properties were violated"
  breaks goes-on-unread "Invariant OnlyFitting is violated"
  breaks one-look-in "Action property OnlyWhenOpen is violated"
  breaks config-first "Action property ToldIsTrue is violated"
  breaks late-counts "Action property Once is violated"
  breaks defect-passes "Invariant OnlyYes is violated"
  breaks hasty "Invariant OnlyApproved is violated"
  breaks stale-yes "Action property NoneOnceClosing is violated"
  for m in no-port-limit awaits-port deaf close-unseen leaves-port; do breaks "$m" "Temporal properties were violated"; done
  for m in forgets-run asks-now-only looks-twice trusts-version; do breaks "$m" "Invariant AsAgreed is violated"; done
  breaks one-run-only "Invariant Survives is violated"
  for m in only-awaited drops-inner; do breaks "$m" "Invariant OwnerHears is violated"; done
  for m in told-from-outside blames-behind; do breaks "$m" "Invariant ToldOnce is violated"; done
  breaks drops-for-gone "Invariant CallerGets is violated"
  breaks separate "Invariant NoOneElse is violated"
  breaks for-ever "Invariant SomebodyHears is violated"
  breaks keeps-it "Invariant NoOneElse is violated"
  breaks lays-next "Invariant NoOneElse is violated"
  breaks blames-removed "Invariant NoOneElse is violated"
  breaks lets-go-early "Invariant HeldWhileItRuns is violated"
  breaks stream-unguarded "Temporal properties were violated"
  breaks by-state "Action property ToldIsTrue is violated"
  breaks by-id "Action property ToldIsTrue is violated"
  breaks left-behind "Action property ToldIsTrue is violated"
  breaks no-second-look "Action property ToldIsTrue is violated"
  breaks stopping-too "Action property ToldIsTrue is violated"
  breaks no-realm-check "Action property ToldIsTrue is violated"
  breaks realm-by-name "Action property ToldIsTrue is violated"
  breaks each-stay "Invariant ToldOnce is violated"
  breaks outlives "Invariant TimersEnd is violated"
  breaks while-closing "Action property NothingOnceClosing is violated"
  breaks first-only "Temporal properties were violated"
  breaks host-only "Temporal properties were violated"
  breaks begins-again "Invariant BeginsOnce is violated"
  breaks old-answer "Action property SaysWhatIsSo is violated"
  breaks asks-anyhow "Action property NoIdleAsk is violated"
  for m in first-missed blind-to-holds only-news new-time; do breaks "$m" "Temporal properties were violated"; done
  breaks early-read "Action property NobodyBlamed is violated"
  breaks one-step-lost "Action property NobodyBlamed is violated"
  breaks any-stop-returns "Action property NobodyBlamed is violated"
  breaks names-apart "Action property NobodyMissed is violated"
  breaks unseen-install "Action property InstallTells is violated"
  breaks early-revival "Action property UndoneRunsAgain is violated"
  breaks no-revival "Action property UndoneRunsAgain is violated"
  breaks stops-at-stuck "Action property ToldAtRest is violated"
  breaks waits-for-caller "Temporal properties were violated"
  for m in stop-asks-closes stop-asks-removal stop-asks-rest removal-asks-closes removal-asks-stop removal-asks-rest rest-asks-closes rest-asks-stop rest-asks-removal steps-only no-cleanup no-clearing no-end; do breaks "$m" "Invariant Sound is violated"; done
  for m in stale drain-as-close; do breaks "$m" "Invariant Precise is violated"; done
  breaks late-look "Action property ToldAtRest is violated"
  for m in names-only unawaited-dependents; do breaks "$m" "Invariant JudgedWasAwaited is violated"; done
  breaks judges-all "Invariant OthersAside is violated"
  breaks held-dependents "Action property OwnFault is violated"
  for m in refused-is-off no-lazy no-off no-removed; do breaks "$m" "Invariant Agree is violated"; done
  for m in wanted-late-look wanted-stops-at-stuck; do breaks "$m" "Action property ToldAtRest is violated"; done
  breaks wanted-waits-for-caller "Temporal properties were violated"
  for m in dispatch-one-look wakes-nobody; do breaks "$m" "Action property MissedForCause is violated"; done
  breaks forgets-at-close "Action property NothingUnasked is violated"
  breaks misses-all "Action property OffIsNotMissed is violated"
  breaks skips-the-stopped "Action property AllAnswered is violated"
  for m in dispatch-waits-for-own wakes-for-ever waits-by-name; do breaks "$m" "Temporal properties were violated"; done
  for m in installs-by-name undoes-by-name; do breaks "$m" "Action property OwnRealmOnly is violated"; done
  breaks stuck-by-name "Invariant NotForTheNext is violated"
fi
echo "formal: $fail failure(s)"
exit $((fail > 0))
