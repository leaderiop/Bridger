#!/usr/bin/env bash
# TLC on LostDefect.tla: the chosen way has no error, and each other way has the one that is named. Usage: check.sh <tla2tools.jar>
set -euo pipefail
cd "$(dirname "$0")"; jar=$1; out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
tlc() { # variant, what it finds
  printf 'SPECIFICATION Spec\nCONSTANT Variant = "%s"\nINVARIANTS Once Heard\nPROPERTY Back\nCHECK_DEADLOCK FALSE\n' "$1" > "$out/$1.cfg"
  java -XX:+UseParallelGC -cp "$jar" tlc2.TLC -workers 1 -metadir "$out/$1" -config "$out/$1.cfg" LostDefect.tla > "$out/$1.log" 2>&1 || true
  if grep -q "$2" "$out/$1.log"; then echo "ok   $1: $2 $(grep -oE '[0-9]+ distinct' "$out/$1.log" | tail -1)"; else echo "FAIL $1: not $2"; tail -30 "$out/$1.log"; return 1; fi
}
tlc chosen "No error has been found"; tlc main "Heard is violated"; tlc drops-child "Heard is violated"; tlc observer "Once is violated"
