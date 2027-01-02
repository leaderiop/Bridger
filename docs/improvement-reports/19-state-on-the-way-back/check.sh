#!/usr/bin/env bash
# Runs the spike's model: bash check.sh <tla2tools.jar> [calls]
cd "$(dirname "$0")" || exit 1
jar=$1 calls=${2:-3} out=$(mktemp -d)
one() { # <name> <Keeps> <Wrong> <properties> <invariants>
  mkdir "$out/$1.t"
  printf 'SPECIFICATION Spec\nCONSTANTS\n MaxRuns = 4\n MaxCalls = %s\n Speaks = {1, 2}\n Also = {1}\n Defs = {1, 2, 3}\n None = None\n Keeps = "%s"\n Wrong = "%s"\nCHECK_DEADLOCK FALSE\nINVARIANTS %s\nPROPERTIES %s\n' "$calls" "$2" "$3" "$5" "$4" >"$out/$1.cfg"
  java -Xmx2g -XX:+UseParallelGC -Djava.io.tmpdir="$out/$1.t" -cp "$jar" tlc2.TLC -workers 2 -metadir "$out/$1.s" -config "$out/$1.cfg" HandoffBack.tla >"$out/$1.log" 2>&1
  echo "$1: $(grep -oE 'No error has been found|(Invariant|Action property|Temporal properties).*violated|^Error: .*' "$out/$1.log" | head -1) $(grep -E '^[0-9]+ states generated, .* 0 states left' "$out/$1.log" | sed 's/ states generated.*, \([0-9]*\) distinct.*/ states, \1 distinct/')"
}
all="OneOutcome OneOwner ColdIsCold NotAfterTheCall" props="Newest ComesBack LetGo"
one unserved unserved none "$props" "$all" &
one main-safe main none "Newest LetGo" "$all" &
one main-loses main none ComesBack OneOutcome & wait
one call call none "Newest" OneOutcome &
one call-owners call none "LetGo" OneOwner &
one reached unserved none NeverBack OneOutcome & wait
one wrong-any-call unserved any-call "$props" "$all" &
one wrong-again unserved again "$props" "$all" &
one wrong-forever unserved forever "$props" "$all" &
one wrong-new-alone unserved new-alone "$props" "$all" &
one wrong-warm unserved warm "$props" "$all" & wait
echo "logs: $out"
