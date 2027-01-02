import { Realm, verifyAuditSequence } from "@bridger/core"
import { Deferred, Effect, Fiber, FileSystem, Schema } from "effect"
import { expect, it } from "vitest"
import { Mailer, Orders } from "../src/contracts.ts"
import { FIRST, LIST, SHOP } from "../src/shops.ts"
import { desiredOf } from "../src/catalog.ts"
import { makeLedger, type Entries } from "../src/ledger.ts"
import { asDesk, directory, opened, run, until } from "./helpers.ts"

const containing = (text: string): unknown => expect.stringContaining(text)
const MAILS: unknown = expect.arrayContaining([{ id: "desk/mailer", state: "active" }])
const signature = (text: string): Entries => FIRST.south.map((entry) => entry.id === "desk/mailer" ? { ...entry, config: { from: "south@desk.example", signature: text } } : entry)
const without = (...ids: ReadonlyArray<string>): Entries => FIRST.south.filter(({ id }) => !ids.includes(id))
type Desk = Effect.Success<ReturnType<typeof opened>>
const idOf = (body: unknown) => Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(body).id
/** What ada asks for in the south. */
const asked = ({ ask }: Desk, entries: Entries) => Effect.map(ask("POST", "/operator/shops/south/changes", { reason: "a better shop", entries }, "ada"), ({ body, status }) => {
  expect(status).toBe(200)
  return `/operator/changes/${idOf(body)}`
})
const approved = (desk: Desk, entries: Entries) => Effect.tap(asked(desk, entries), (path) => Effect.map(desk.ask("POST", `${path}/approve`, undefined, "bob"), ({ status }) => { expect(status).toBe(200) }))
const running = ({ ask }: Desk, shop: string) => Effect.map(ask("GET", `/operator/shops/${shop}`), ({ body }) => body)

it("a change is planned, approved by somebody else and applied, and is still there after a stop", run(Effect.gen(function* () {
  const path = yield* directory
  yield* Effect.scoped(Effect.gen(function* () {
    const desk = yield* opened(path), { ask } = desk
    const change = yield* ask("POST", "/operator/shops/south/changes", { reason: "a better shop", entries: signature("Bye") }, "ada")
    expect(change).toMatchObject({ status: 200, body: {
      id: "change-1", requestedBy: { id: "ada", kind: "user" }, progress: { state: "waiting" },
      plan: { entries: [{ target: { id: "desk/mailer", realm: "south" }, actions: ["reconfigure"], configChange: { paths: ["signature"] } }] }
    } })
    const to = (step: string, by: string) => ask("POST", `/operator/changes/change-1/${step}`, undefined, by)
    expect(yield* to("apply", "bob")).toEqual({ status: 409, body: { reasons: ["change-1 waits for its approval"] } })
    for (const by of ["ada", "ada/task-7", "bob/task-7"]) expect((yield* to("approve", by)).status).toBe(409)
    expect(yield* to("approve", "bob")).toMatchObject({ status: 200, body: { progress: { state: "approved", approvedBy: { id: "bob" } } } })
    expect(yield* to("apply", "ada/task-7")).toMatchObject({ status: 200, body: { progress: { state: "applied", approvedBy: { id: "bob" }, appliedBy: { id: "ada/task-7", kind: "service" } } } })
    expect((yield* to("apply", "ada")).status).toBe(409)
    expect(yield* running(desk, "south")).toMatchObject({ entries: signature("Bye") })
  }))
  const desk = yield* opened(path)
  expect(yield* running(desk, "south")).toMatchObject({ entries: signature("Bye") })
  expect(yield* desk.ask("GET", "/operator/changes/change-1")).toMatchObject({ body: { progress: { state: "applied" } } })

  const trail = yield* desk.ledger.trail, { duplicates, gaps, outOfOrder } = verifyAuditSequence(trail)
  expect([gaps, duplicates, outOfOrder]).toEqual([[], [], []])
  expect(new Set(trail.filter(({ correlationId }) => correlationId === "change-1").map(({ actor }) => actor.id))).toContain("ada/task-7")
})))

it("the gate refuses what nobody has approved, whatever way it comes", run(Effect.gen(function* () {
  const desk = yield* opened(yield* directory), south = yield* desk.host.realms.get("south"), north = yield* desk.host.realms.get("north")
  const bob = (correlationId: string) => ({ context: { actor: { id: "bob", kind: "user" }, correlationId } } as const)
  const reasonOf = (work: Effect.Effect<unknown, { readonly message: string }>) => Effect.map(Effect.flip(work), ({ message }) => message)
  yield* asked(desk, without("desk/mailer"))
  expect(yield* reasonOf(south.plugin("desk/mailer").remove(bob("else")))).toContain("nobody has asked for this change")
  expect(yield* reasonOf(south.reconcile(LIST, yield* desiredOf(without("desk/mailer")), bob("change-1")))).toContain("waits for the approval of change-1")
  yield* desk.ask("POST", "/operator/changes/change-1/approve", undefined, "bob")
  expect(yield* reasonOf(north.plugin("desk/minimum").remove(bob("change-1")))).toContain("change-1 is about south")
  // Nobody becomes the application by its name.
  expect(yield* reasonOf(north.plugin("desk/minimum").remove({ context: { actor: { id: "desk", kind: "user" } } }))).toContain("nobody has asked")
  expect(yield* running(desk, "south")).toMatchObject({ plugins: MAILS })
})))

it("a plan that no longer holds changes nothing", run(Effect.gen(function* () {
  const path = yield* directory, later = yield* Effect.scoped(Effect.gen(function* () {
    const desk = yield* opened(path), change = yield* approved(desk, without("desk/mailer")), south = yield* desk.host.realms.get("south")
    yield* south.plugin("desk/mailer").reconfigure({ config: { from: "other@desk.example", signature: "" }, ...asDesk })
    expect(yield* desk.ask("POST", `${change}/apply`, undefined, "bob")).toMatchObject({ status: 200, body: { progress: { state: "stale", why: containing("desk/mailer") } } })
    expect(yield* running(desk, "south")).toMatchObject({ entries: FIRST.south, plugins: MAILS })
    expect((yield* desk.ask("POST", `${change}/apply`, undefined, "bob")).status).toBe(409)
    return yield* approved(desk, without("desk/mailer"))
  }))
  // It was made for a shop that somebody had changed by hand, and that is gone now.
  const desk = yield* opened(path)
  expect(yield* desk.ask("POST", `${later}/apply`, undefined, "bob")).toMatchObject({ body: { progress: { state: "stale" } } })
})))

it("an approval outlives a restart, unless the shop has changed meanwhile", run(Effect.gen(function* () {
  const path = yield* directory, [first, second] = yield* Effect.scoped(Effect.gen(function* () {
    const desk = yield* opened(path)
    return [yield* approved(desk, signature("Bye")), yield* approved(desk, signature("Cheers"))] as const
  }))
  const desk = yield* opened(path), apply = (change: string) => desk.ask("POST", `${change}/apply`, undefined, "bob")
  expect(yield* apply(first)).toMatchObject({ status: 200, body: { progress: { state: "applied", approvedBy: { id: "bob" } } } })
  expect(yield* running(desk, "south")).toMatchObject({ entries: signature("Bye") })
  // The same field would change, but it is no longer what was there when that was approved.
  expect(yield* apply(second)).toMatchObject({ body: { progress: { state: "stale", why: containing("the host is not as the list `from` says") } } })
  expect(yield* running(desk, "south")).toMatchObject({ entries: signature("Bye") })
})))

it("a rehearsal tells whether the list runs, and touches no shop", run(Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem, path = yield* directory, desk = yield* opened(path), files = (yield* fs.readDirectory(path)).sort()
  const good = yield* asked(desk, signature("Bye")), bad = yield* asked(desk, without("desk/database")), before = yield* running(desk, "south")
  expect(yield* desk.ask("POST", `${good}/rehearse`, undefined, "ada")).toEqual({ status: 200, body: { ran: true } })
  expect(yield* desk.ask("POST", `${bad}/rehearse`, undefined, "ada")).toMatchObject({ status: 409, body: { reasons: [containing("desk/Database")] } })
  expect(yield* running(desk, "south")).toEqual(before)
  expect((yield* desk.host.snapshot).realms.map(({ id }) => id).sort()).toEqual(["default", "north", "south"])
  expect((yield* fs.readDirectory(path)).sort()).toEqual(files)

  // What is rehearsed does not see the orders of the shop.
  yield* desk.ask("PUT", "/shops/south/baskets/ada/chair", { quantity: 1 })
  yield* desk.ask("POST", "/shops/south/orders", { customer: "ada", destination: "home" })
  const { realm } = yield* Realm.ephemeral(desk.host, { realm: SHOP, plugins: yield* desiredOf(FIRST.south), ...asDesk })
  expect(yield* realm.use(Orders, ({ all }) => all)).toEqual([])
})))

it("a list that does not run is taken back, and only one of two calls applies a change", run(Effect.gen(function* () {
  const desk = yield* opened(yield* directory), bad = yield* approved(desk, without("desk/database"))
  expect(yield* desk.ask("POST", `${bad}/apply`, undefined, "bob")).toMatchObject({ body: { progress: { state: "failed" } } })
  expect(yield* running(desk, "south")).toMatchObject({ entries: FIRST.south })
  expect((yield* desk.ask("GET", "/shops/south/orders")).status).toBe(200)

  const good = yield* approved(desk, signature("Bye")), apply = desk.ask("POST", `${good}/apply`, undefined, "bob")
  expect((yield* Effect.all([apply, apply], { concurrency: 2 })).map(({ status }) => status)).toEqual(expect.arrayContaining([200, 409]))
})))

it("says what is wrong with a request for a change", run(Effect.gen(function* () {
  const { ask } = yield* opened(yield* directory)
  const change = (entries: unknown, by?: string) => ask("POST", "/operator/shops/south/changes", { reason: "why not", entries }, by)
  expect((yield* change(FIRST.south)).status).toBe(400)
  expect(yield* change(FIRST.south, "ada")).toEqual({ status: 409, body: { reasons: ["it would change nothing"] } })
  expect(yield* change([{ id: "desk/basket", version: "9.0.0" }], "ada")).toEqual({ status: 422, body: { reasons: ["there is no desk/basket 9.0.0"] } })
  const wrong = FIRST.south.map((entry) => entry.id === "desk/mailer" ? { ...entry, config: { from: 1 } } : entry)
  expect(yield* change(wrong, "ada")).toMatchObject({ status: 409, body: { reasons: [containing("desk/mailer")] } })
  expect((yield* ask("POST", "/operator/changes/change-9/approve", undefined, "ada")).status).toBe(404)
})))

it("a shop that does not get up keeps neither the other nor the operators out", run(Effect.gen(function* () {
  const path = yield* directory
  yield* Effect.scoped(Effect.flatMap(makeLedger(`${path}/ledger.sqlite`), (ledger) => ledger.setEntries("south", without("desk/database"))))
  const desk = yield* opened(path)
  expect((yield* desk.ask("GET", "/shops/south/orders")).status).toBe(503)
  expect((yield* desk.ask("GET", "/shops/north/orders")).status).toBe(200)
  const fix = yield* approved(desk, FIRST.south)
  expect(yield* desk.ask("POST", `${fix}/apply`, undefined, "bob")).toMatchObject({ body: { progress: { state: "applied" } } })
  expect((yield* desk.ask("GET", "/shops/south/orders")).status).toBe(200)
  expect(yield* Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(`${path}/south.sqlite`))).toBe(true)
})))

it("a change is written down also when whoever applies it hangs up", run(Effect.gen(function* () {
  const desk = yield* opened(yield* directory), change = yield* approved(desk, without("desk/mailer")), south = yield* desk.host.realms.get("south")
  const isUsed = yield* Deferred.make<void>(), goOn = yield* Deferred.make<void>()
  const using = yield* Effect.forkChild(south.use(Mailer, () => Effect.andThen(Deferred.succeed(isUsed, undefined), Deferred.await(goOn))))
  yield* Deferred.await(isUsed)
  const applying = yield* Effect.forkChild(desk.ask("POST", `${change}/apply`, undefined, "bob"))
  yield* until(south.snapshot, ({ plugins }) => plugins.some(({ id, state }) => id === "desk/mailer" && state === "stopping"))
  yield* Fiber.interrupt(applying)
  yield* Deferred.succeed(goOn, undefined)
  yield* Fiber.join(using)
  yield* until(Effect.map(desk.ask("GET", change), ({ body }) => JSON.stringify(body)), (body) => body.includes("\"state\":\"applied\""))
  expect(yield* running(desk, "south")).toMatchObject({ entries: without("desk/mailer") })
})))
