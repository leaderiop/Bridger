// What operators ask for. Nobody checks that they are who they say: see the README.
import { Actor, type Bridger } from "@bridger/core"
import { Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, type HttpServerError } from "effect/http"
import { type Changes } from "./changes.ts"
import { said } from "./http.ts"
import { Change, Entries } from "./ledger.ts"
import { Shop } from "./shops.ts"

const Who = Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,40}$/))
/** A person, or an agent that works for one. */
const actor = Effect.map(HttpServerRequest.schemaHeaders(Schema.Struct({ "x-user": Who, "x-agent": Schema.optionalKey(Who) })), (given) => {
  const user: Actor = { id: given["x-user"], kind: "user" }, agent = given["x-agent"]
  return agent === undefined ? user : Actor.narrow(user, agent)
})
const shopOf = Effect.map(HttpRouter.schemaPathParams(Schema.Struct({ shop: Shop })), ({ shop }) => shop)
const changeOf = Effect.map(HttpRouter.schemaPathParams(Schema.Struct({ id: Schema.String })), ({ id }) => id)
const Asked = Schema.Struct({ reason: Schema.NonEmptyString, entries: Entries })

type Failures<K extends keyof Changes["Service"]> = Changes["Service"][K] extends (...args: never) => Effect.Effect<unknown, infer E> ? E : never
type Expected = Schema.SchemaError | HttpServerError.HttpServerError | Failures<keyof Changes["Service"]>
const statusOf = (error: Expected): number => {
  switch (error._tag) {
    case "SchemaError": case "HttpServerError": return 400
    case "UnknownChange": return 404
    case "ChangeRefused": case "ReasonRequired": case "Unattributed": return 409
    case "NotInCatalog": return 422
    case "UnknownRealm": case "RealmRetiring": case "HostClosed": case "AuditUnavailable": return 503
  }
}
const answering = <A, R>(work: Effect.Effect<A, Expected, R>) => work.pipe(
  Effect.map((value) => HttpServerResponse.jsonUnsafe(value)), Effect.catch((error) => Effect.succeed(said(statusOf(error), [error.message]))))
const shown = (change: Change) => Effect.orDie(Schema.encodeEffect(Schema.toCodecJson(Change))(change))

export const operatorRoutes = (host: Bridger.Host, changes: Changes["Service"]) => Layer.mergeAll(
  HttpRouter.add("GET", "/operator/shops/:shop", answering(Effect.gen(function* () {
    const shop = yield* shopOf, realm = yield* host.realms.get(shop), { plugins } = yield* realm.snapshot
    return { entries: yield* changes.entriesOf(shop), plugins: plugins.map(({ id, state }) => ({ id, state })) }
  }))),
  HttpRouter.add("POST", "/operator/shops/:shop/changes", answering(Effect.gen(function* () {
    const shop = yield* shopOf, by = yield* actor, { entries, reason } = yield* HttpServerRequest.schemaBodyJson(Asked)
    return yield* shown(yield* changes.request({ shop, by, reason, entries }))
  }))),
  HttpRouter.add("GET", "/operator/changes/:id", answering(Effect.gen(function* () { return yield* shown(yield* changes.get(yield* changeOf)) }))),
  HttpRouter.add("POST", "/operator/changes/:id/rehearse", answering(Effect.gen(function* () {
    yield* changes.rehearse(yield* changeOf, yield* actor)
    return { ran: true }
  }))),
  HttpRouter.add("POST", "/operator/changes/:id/approve", answering(Effect.gen(function* () { return yield* shown(yield* changes.approve(yield* changeOf, yield* actor)) }))),
  HttpRouter.add("POST", "/operator/changes/:id/apply", answering(Effect.gen(function* () { return yield* shown(yield* changes.apply(yield* changeOf, yield* actor)) })))
)
