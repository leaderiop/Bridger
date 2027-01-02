#!/usr/bin/env bash
# Checks each rule of SharedShutdown.tla. Wants java, and the jar of TLC as $TLA_JAR.
set -euo pipefail
cd "$(dirname "$0")"; out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT
for rule in together holders must patient front; do for what in "INVARIANTS Answered" "PROPERTIES Ends"; do
  printf 'SPECIFICATION Spec\nCONSTANTS\n  Rule = "%s"\n%s\nCHECK_DEADLOCK FALSE\n' "$rule" "$what" > "$out/x.cfg"
  java -cp "$TLA_JAR" tlc2.TLC -workers 1 -metadir "$out/$rule-${what%% *}" -config "$out/x.cfg" SharedShutdown.tla > "$out/x.log" 2>&1 || true
  echo "$rule, ${what#* }: $(grep -oE 'No error has been found|is violated|properties were violated|Error: .*' "$out/x.log" | head -1), $(grep -oE '[0-9]+ distinct' "$out/x.log" | tail -1)"
done; done
