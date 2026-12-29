#!/usr/bin/env bash
# verify-events.sh — the event catalog and its call sites (improvement report 04, R2).
#
# Usage: bash references/core/scripts/verify-events.sh [--write]
#
# Requires bash and python3 (standard library only). Extracts every event the system declares:
#   host events    the `HostEventBody` tags of prototypes/host-core/src/events.ts, against the union in 13;
#   bus events     every `Event.<mode><...>(id)` in references/**/*.md, and every `Event.make<...>()(id, { mode })`, the form the
#                  prototype keeps (CCR-BR-077), in prototypes/host-core/src;
#   hook points    every `HookPoint.make<...>(name` in the same places.
# and checks: each bus event declares a mode; one id is never declared with two modes; in every file, an event
# constant is dispatched and listened to only with its own mode; every host event of the prototype is specified in 13;
# and appendices/event-catalog.md equals what is extracted (a new event needs its row in the same change).
# --write regenerates the catalog. Exit status 1 on any failure.
set -euo pipefail
SPEC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$SPEC_DIR/../.." && pwd)"
exec python3 - "$SPEC_DIR" "$REPO_ROOT" "${1:-}" <<'PY'
import os, re, sys
SPEC, ROOT, ARG = sys.argv[1], sys.argv[2], sys.argv[3]
CATALOG = os.path.join(SPEC, "appendices", "event-catalog.md")
def read(p):
    with open(p, encoding="utf-8") as f: return f.read()
def rel(p): return os.path.relpath(p, ROOT) if p.startswith(ROOT) else p
def walk(base, ext, skip=()):
    for d, ds, fs in os.walk(base):
        ds[:] = sorted(x for x in ds if x not in ("node_modules", ".git", "test", "dist") and x not in skip)
        for f in sorted(fs):
            if f.endswith(ext): yield os.path.join(d, f)

fails = []
MODES = ("emit", "parallel", "check", "ask", "serial", "waterfall")   # `serial`: only the prototype still has it (CCR-BR-111)
MAKE = re.compile(r'Event\.make<.*?>\(\)\(\s*"([^"]+)"\s*(?:,\s*\{([^}]*)\})?\s*\)')
BYMODE = re.compile(r'\bEvent\.(emit|parallel|check|ask|waterfall)(?:<(?:[^<>]|=>|<(?:[^<>]|=>|<(?:[^<>]|=>)*>)*>)*>)?\(\s*"([^"]+)"(?:[^()]|\([^()]*\))*\)')
def modes_of(t):
    """variable name -> mode, for the event constants a text declares in either form."""
    out = {m.group(1): m.group(2) for m in re.finditer(r'(?:const|let)\s+(\w+)\s*=\s*Event\.make<.*?>\(\)\(\s*"[^"]+"\s*,\s*\{[^}]*mode:\s*"(\w+)"', t)}
    out.update({m.group(1): m.group(2) for m in re.finditer(r'(?:const|let)\s+(\w+)\s*=\s*' + BYMODE.pattern, t)})
    return out
bus, files = [], []   # bus: (id, mode, file)
EXTRA = os.environ.get("VERIFY_EVENTS_EXTRA")   # a directory of fixtures to check as well (the script's own test); the catalog is then not compared
sources = list(walk(os.path.join(ROOT, "prototypes/host-core/src"), ".ts")) + list(walk(os.path.join(ROOT, "references"), ".md"))
if EXTRA: sources += list(walk(EXTRA, ".ts")) + list(walk(EXTRA, ".md"))
for p in sources:
    t = read(p)
    for m in MAKE.finditer(t):
        ident, opts = m.group(1), m.group(2) or ""
        mode = re.search(r'mode:\s*"(\w+)"', opts)
        if not mode or mode.group(1) not in MODES:
            fails.append(f"{rel(p)}: Event.make for {ident!r} declares no mode (one of {', '.join(MODES)})"); continue
        bus.append((ident, mode.group(1), rel(p)))
    for m in BYMODE.finditer(t): bus.append((m.group(2), m.group(1), rel(p)))
# every use of `Event` must be a recognised declaration: a helper that builds keys, or a computed id or mode, would hide them from this check
for p in sources:
    t = read(p)
    total = len(re.findall(r'\bEvent\.(?:make<|(?:emit|parallel|check|ask|serial|waterfall)[<(])', t))
    seen = len(MAKE.findall(t)) + len(BYMODE.findall(t))
    if total != seen and not p.endswith("bus.ts"):
        fails.append(f"{rel(p)}: {total - seen} use(s) of Event are not a declaration with a literal id and mode (a helper-built key is not checked)")
# one id, one mode
by_id = {}
for ident, mode, f in bus: by_id.setdefault(ident, set()).add(mode)
for ident, ms in sorted(by_id.items()):
    if len(ms) > 1: fails.append(f"event {ident!r} is declared with more than one mode: {sorted(ms)}")

def exported_events(path, seen=None):
    """name -> mode of the events a module exports: its own `export const`, `export { x } from` and `export * from` (followed)."""
    seen = seen or set()
    if path in seen or not os.path.exists(path): return {}
    seen.add(path)
    t, out = read(path), {}
    out.update({name: mode for name, mode in modes_of(t).items() if re.search(r'export\s+const\s+' + name + r'\b', t)})
    for m in re.finditer(r'export\s*\{([^}]*)\}\s*from\s*"(\.[^"]*?)(?:\.js)?"', t):
        sub = exported_events(os.path.normpath(os.path.join(os.path.dirname(path), m.group(2) + ".ts")), seen)
        for part in m.group(1).split(","):
            names = [x.strip() for x in part.split(" as ")]
            if names[0] in sub: out[names[-1]] = sub[names[0]]
    for m in re.finditer(r'export\s*\*\s*from\s*"(\.[^"]*?)(?:\.js)?"', t): out.update(exported_events(os.path.normpath(os.path.join(os.path.dirname(path), m.group(1) + ".ts")), seen))
    return out

# call sites: a constant of one mode is dispatched / listened to with that mode only (prototype src, tests, spec snippets)
DISP = {"emit": "emit", "parallel": "parallel", "check": "check", "ask": "ask", "serial": "serial", "waterfall": "waterfall",
        "on": ("emit", "parallel", "check", "ask", "serial"), "around": ("waterfall",), "observe": ("waterfall",)}
checked = 0
for p in sources + list(walk(os.path.join(ROOT, "prototypes/host-core/test"), ".ts")):
    t = read(p)
    consts = modes_of(t)
    for im in re.finditer(r'import\s*\{([^}]*)\}\s*from\s*"(\.[^"]*?)(?:\.js)?"', t):
        exported = exported_events(os.path.normpath(os.path.join(os.path.dirname(p), im.group(2) + ".ts")))
        for part in im.group(1).split(","):
            names = [x.strip() for x in part.split(" as ")]
            if names[0] in exported: consts[names[-1]] = exported[names[0]]
    for im in re.finditer(r'import\s*\*\s*as\s+(\w+)\s+from\s*"(\.[^"]*?)(?:\.js)?"', t):
        for nm, md in exported_events(os.path.normpath(os.path.join(os.path.dirname(p), im.group(2) + ".ts"))).items(): consts[f"{im.group(1)}.{nm}"] = md
    for name, mode in consts.items():
        if mode is None: continue
        for m in re.finditer(r'\.(emit|parallel|check|ask|serial|waterfall|on|around|observe)\(\s*' + re.escape(name) + r'\b', t):
            checked += 1
            ok = DISP[m.group(1)]; ok = (ok,) if isinstance(ok, str) else ok
            if mode not in ok:
                line = t.count("\n", 0, m.start()) + 1
                if "@ts-expect-error" in t.split("\n")[line - 2]: continue   # a deliberate mismatch the compiler is asserted to refuse
                fails.append(f"{rel(p)}:{line}: {name} is a {mode!r} event used with .{m.group(1)}()")

# a dispatch or listener registration whose key is a bare identifier that is neither declared nor imported in the file is flagged in the prototype's own source
for p in [x for x in sources if x.endswith(".ts") and not x.endswith("bus.ts")]:
    t = read(p)
    for m in re.finditer(r'\bbus\.(emit|parallel|check|ask|serial|waterfall|on|around|observe)\(\s*([A-Za-z_]\w*)\b', t):
        name = m.group(2)
        n = re.escape(name)
        declared = re.search(r'\b(?:const|let|var)\s+' + n + r'\b', t) or re.search(r'import[^;]*\b' + n + r'\b[^;]*from', t) or re.search(r'\([^()]*\b' + n + r'\b[^()]*\)\s*(?::[^=]*)?=>', t) or re.search(r'function[^(]*\([^)]*\b' + n + r'\b', t)
        if not declared: fails.append(f"{rel(p)}: .{m.group(1)}({name}) uses a key nothing in the file declares or imports")

# hook points: the roles a point serves are in its type arguments, HookPoint.make<In, Enrich, Advice, Code>: a `never` Enrich or Advice
# or Code means no enrich, no advise, no veto role (report 05 R6, DX-06; a role mismatch is also a compile error in the hook).
def split_args(a):
    out, depth, cur = [], 0, ""
    for ch in a:
        if ch in "<([{": depth += 1
        elif ch in ">)]}": depth -= 1
        if ch == "," and depth == 0: out.append(cur.strip()); cur = ""
        else: cur += ch
    out.append(cur.strip())
    return out
hooks, hook_roles = [], {}
for p in sources:
    t = read(p)
    for m in re.finditer(r'(?:(?:const|let)\s+(\w+)\s*=\s*(?:yield\*\s*)?)?HookPoint\.make<((?:[^<>]|<[^<>]*>)*)>\(\s*"([^"]+)"', t):
        var, targs, name = m.group(1), split_args(m.group(2)), m.group(3)
        hooks.append((name, rel(p)))
        g = lambda i: targs[i].strip() if len(targs) > i else "never"
        roles = ["enrich"] * (g(1) != "never") + ["advisory"] * (g(2) != "never") + ["veto"] * (g(3) != "never")
        hook_roles.setdefault(name, set()).update(roles)
        if var:   # a register of a role the point's type arguments rule out, in the same file
            for r in re.finditer(re.escape(var) + r'\.register\([^;]*?role:\s*"(veto|enrich|advisory)"', t, re.S):
                if r.group(1) not in roles: fails.append(f"{rel(p)}: {var}.register uses role '{r.group(1)}' on hook point {name}, whose type arguments allow {roles or 'none'}")

# host events
ev_ts = read(os.path.join(ROOT, "prototypes/host-core/src/events.ts"))
body = ev_ts[ev_ts.index("export type HostEventBody"):ev_ts.index("export type HostEvent =")]
host_events = {}
for m in re.finditer(r'\{ readonly type: "([\w-]+)"([^}]*)\}', body):
    fields = re.findall(r'readonly (\w+)(\??):', m.group(2))
    host_events[m.group(1)] = ", ".join(f + q for f, q in fields)
spec13 = read(os.path.join(SPEC, "behaviors/13-observability-and-diagnostics.md"))
union = spec13[spec13.index("type HostEvent"):]
union = union[:union.index("```")]
spec_tags = set(re.findall(r'type: "([\w-]+)"', union))
for tag in sorted(host_events):
    if tag not in spec_tags: fails.append(f"host event {tag!r} is in events.ts but not in the HostEvent union of 13")
mentions = {}
for d in ("behaviors",):
    for p in walk(os.path.join(SPEC, d), ".md"):
        t = read(p)
        for tag in host_events:
            if f"`{tag}`" in t: mentions.setdefault(tag, []).append(os.path.basename(p).split("-")[0])

# hook-point option defaults: every HookPointOptions field of 31 has a row in the "Option defaults" table, and every row names a field
spec31 = read(os.path.join(SPEC, "behaviors/31-hook-points.md"))
iface = spec31[spec31.index("interface HookPointOptions"):]
iface = iface[:iface.index("\n}\n")]
option_keys = re.findall(r'^\s{2}readonly (\w+)\??:', iface, re.M)
table = spec31[spec31.index("**Option defaults.**"):]
table = table[:table.index("\n\n", table.index("| Option |"))]
rows = re.findall(r'^\| `(\w+)` \|', table, re.M)
for k in option_keys:
    if k not in rows: fails.append(f"31: HookPointOptions.{k} has no row in the Option defaults table")
for k in rows:
    if k not in option_keys: fails.append(f"31: the Option defaults table names {k!r}, which HookPointOptions does not have")
proto_hooks = read(os.path.join(ROOT, "prototypes/host-core/src/hooks.ts"))
proto_iface = proto_hooks[proto_hooks.index("export interface HookPointOptions"):]
proto_iface = proto_iface[:proto_iface.index("\n}\n")]
for k in set(re.findall(r'^\s{2}readonly (\w+)\??:', proto_iface, re.M)) ^ set(option_keys):
    fails.append(f"HookPointOptions.{k} is in one of spec 31 and hooks.ts and not the other")

for what, spec_text, code in (("breaker", '{ failures: 5, window: "1 minute", cooldown: "30 seconds" }', "{ failures: 5, window: 60_000, cooldown: 30_000 }"),
                              ("breakerScope", '| `breakerScope` | `"contribution"`', 'o.breakerScope ?? "contribution"'),
                              ("dormant", '{ veto: "wake", enrich: "skip", advisory: "skip" }', 'veto: "wake" as "wake" | "deny", enrich: "skip" as "wake" | "skip", advisory: "skip" as "wake" | "skip"'),
                              ("allowSkipOnVeto", '| `allowSkipOnVeto` | `false`', 'o.allowSkipOnVeto !== true'),
                              ("allowNoLink", '| `allowNoLink` | `false`', '!o.allowNoLink')):
    if spec_text not in table: fails.append(f"31: the Option defaults table no longer states the default of {what}")
    if code not in proto_hooks: fails.append(f"hooks.ts no longer implements the default of {what} the table states")
proto_required = set(re.findall(r'^\s{2}readonly (\w+):', proto_iface, re.M))   # no `?`: the prototype demands it
for m in re.finditer(r'^\| `(\w+)` \| ([^|]*)\|', table, re.M):
    key, dflt = m.group(1), m.group(2).strip()
    if dflt.startswith("required") and key not in proto_required: fails.append(f"31: {key} is `required` in the table but optional in hooks.ts")
    if not dflt.startswith("required") and key in proto_required: fails.append(f"31: {key} has a default in the table but hooks.ts requires it")
    if dflt.startswith("none") or dflt.startswith("no "):
        if f"o.{key} ?? " in proto_hooks: fails.append(f"hooks.ts gives {key} a default the table says it lacks")
if "| `drainTimeout` | 30 seconds" not in table: fails.append("31: drainTimeout default missing")
if "?? 30_000" not in read(os.path.join(ROOT, "prototypes/host-core/src/registry.ts")): fails.append("registry.ts: the 30 s drainTimeout default the table states is gone")

# the catalog
L = []
L.append("# Appendix — Event catalog\n")
L.append("> **Document Control**\n>\n> | Property       | Value                                                        |\n> | -------------- | ------------------------------------------------------------ |\n> | Document ID    | BRIDGER-APP-03                                               |\n> | Revision       | 0.1                                                          |\n> | Effective Date | — (pending approval)                                         |\n> | Status         | Draft                                                        |\n> | Author         | Bridger Engineering                                          |\n> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |\n> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |\n> | Classification | Appendix — Informative                                       |\n> | Change History | 0.1 (2026-11-22): Generated by `scripts/verify-events.sh --write` (improvement report 04, R2) |\n\n---\n")
L.append("This appendix is **generated**; do not edit it by hand. `bash references/core/scripts/verify-events.sh` fails when it differs from what the sources declare, so a new event, hook point or host event needs its row in the same change (PROC rule: [change control](../process/change-control.md)). It is informative: the normative text is in [16](../behaviors/16-event-bus.md), [13](../behaviors/13-observability-and-diagnostics.md) and [31](../behaviors/31-hook-points.md).\n")
L.append("## Bus events (`Event`)\n\nEach event has exactly one dispatch mode (BEH-BR-138). Declarations are those of `prototypes/host-core/src` and of the specifications; test fixtures are not listed.\n")
L.append("| Event id | Mode | Declared in |\n| --- | --- | --- |")
for ident in sorted(by_id):
    mode = sorted(by_id[ident])[0]
    where = sorted({f for i, m, f in bus if i == ident})
    L.append(f"| `{ident}` | `{mode}` | {', '.join('`'+w+'`' for w in where)} |")
if not by_id: L.append("| — | — | — |")
L.append("\n## Hook points (`HookPoint.make`)\n")
L.append("| Hook point | Roles | Declared in |\n| --- | --- | --- |")
for name in sorted({h for h, _ in hooks}):
    L.append(f"| `{name}` | {', '.join(sorted(hook_roles.get(name, ())) ) or 'none'} | {', '.join('`'+f+'`' for f in sorted({f for h, f in hooks if h == name}))} |")
if not hooks: L.append("| — | — | — |")
L.append("\n## Host events (`Host.events`)\n\nThe `HostEventBody` tags of the prototype. \"Specified in\" lists the behaviour files that name the tag.\n")
L.append("| Tag | Fields (besides the common ones) | Specified in |\n| --- | --- | --- |")
for tag in sorted(host_events):
    L.append(f"| `{tag}` | {('`' + host_events[tag] + '`') if host_events[tag] else '—'} | {', '.join(sorted(set(mentions.get(tag, [])))) or '—'} |")
only_spec = sorted(spec_tags - set(host_events))
L.append("\nSpecified in 13 and not in the prototype: " + (", ".join(f"`{t}`" for t in only_spec) if only_spec else "none") + ".\n")
out = "\n".join(L)

if ARG == "--write":
    with open(CATALOG, "w", encoding="utf-8") as f: f.write(out)
    print(f"wrote {rel(CATALOG)}")
else:
    cur = read(CATALOG) if os.path.exists(CATALOG) else ""
    if cur != out and not EXTRA: fails.append("appendices/event-catalog.md is stale; run `bash references/core/scripts/verify-events.sh --write` and commit it")
print(f"verify-events: {len(option_keys)} hook options, {len(by_id)} bus events, {len({h for h,_ in hooks})} hook points, {len(host_events)} host events, {checked} call sites checked")
for f in fails: print("[FAIL   ]", f)
print(f"{len(fails)} failure(s)")
sys.exit(1 if fails else 0)
PY
