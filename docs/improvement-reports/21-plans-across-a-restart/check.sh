#!/usr/bin/env bash
# Checks each rule of PlanRestart.tla. Wants java, and the jar of TLC as $TLA_JAR.
set -euo pipefail
cd "$(dirname "$0")"; out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT
for rule in never ignore list unpinned trusting nothing; do
  printf 'SPECIFICATION Spec\nCONSTANTS\n  Rule = "%s"\n  Last = 2\nINVARIANTS AsAgreed Survives\nCHECK_DEADLOCK FALSE\n' "$rule" > "$out/$rule.cfg"
  java -cp "$TLA_JAR" tlc2.TLC -workers 2 -metadir "$out/$rule" -config "$out/$rule.cfg" PlanRestart.tla > "$out/$rule.log" 2>&1 || true
  echo "$rule: $(grep -oE 'No error has been found|Invariant [A-Za-z]+ is violated|Error: .*' "$out/$rule.log" | head -1), $(grep -oE '[0-9]+ distinct' "$out/$rule.log" | tail -1)"
  [ -z "${TRACE:-}" ] || [ "$TRACE" != "$rule" ] || cat "$out/$rule.log"
done
