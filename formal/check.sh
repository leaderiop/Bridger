#!/usr/bin/env bash
# Checks the models with TLC, and that each guard that is left out of one breaks the property that needs it.
#   bash formal/check.sh        Needs Java 11 or later. The first run downloads TLC.
set -u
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
(
  module=ListTurns; tlc turns turns.cfg 1; tlc turns-two turns-two.cfg 1 -coverage 1
  for m in blind-queue no-refusal no-look-ahead; do mutant "$m" turns-two.cfg; tlc "$m" "$out/$m.cfg" 1; done
  module=BuildWork; tlc build-work build-work.cfg 1 -coverage 1
  for m in unknown-jobs forgets-inner; do mutant "$m" build-work.cfg; tlc "$m" "$out/$m.cfg" 1; done
  module=RealmRetire; tlc retire retire.cfg 1 -coverage 1
  for m in one-look from-outside early-find unseen-caller blind-end by-name reopens still-lent; do mutant "$m" retire.cfg; tlc "$m" "$out/$m.cfg" 1; done
) &
wait

for case in pair chain diamond liveness family used nested family-liveness deaths family-deaths deaths-liveness endless turns turns-two build-work retire; do passes "$case"; done
# In neither of the two that count them.
idle() { grep -E '^<[A-Za-z]+ line .*>: 0:0$' "$out/$1.log" | cut -d' ' -f1 | sort -u; }
never="$(comm -12 <(idle used) <(idle family-deaths))"
for case in used family-deaths; do grep -qE '^<Take line .*>: [0-9]+:[1-9]' "$out/$case.log" || bad "$case" "TLC did not say which actions were taken"; done
[ -z "$never" ] || bad used "actions that never happen: $never"
for case in turns-two build-work retire; do [ -z "$(idle "$case")" ] || bad "$case" "actions that never happen: $(idle "$case")"; done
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
breaks blind-queue "Temporal properties were violated"
breaks no-refusal "Temporal properties were violated"
breaks no-look-ahead "Invariant WholeSeesItself is violated"
breaks unknown-jobs "Invariant JobsHaveWhatTheyUse is violated"
breaks forgets-inner "Invariant JobsHaveWhatTheyUse is violated"
breaks one-look "Action property NothingNew is violated"
breaks from-outside "Action property NothingNew is violated"
breaks early-find "Action property NothingMissed is violated"
breaks unseen-caller "Invariant CallerSeenFirst is violated"
breaks blind-end "Invariant GoneIsEmpty is violated"
breaks by-name "Action property OwnRealmOnly is violated"
breaks reopens "Action property NeverOpensAgain is violated"
breaks still-lent "Temporal properties were violated"
echo "formal: $fail failure(s)"
exit $((fail > 0))
