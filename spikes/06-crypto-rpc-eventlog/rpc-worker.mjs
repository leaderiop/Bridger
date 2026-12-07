// Worker-thread side of SPK-06-15 (plain ESM so no TS loader is needed in the worker).
import { Effect, Layer, Schema } from "effect"
import { Rpc, RpcGroup, RpcServer } from "effect/rpc"
import * as NodeWorkerRunner from "@effect/platform-node/NodeWorkerRunner"
const Ping = Rpc.make("Ping", { payload: { n: Schema.Number }, success: Schema.Number })
const G = RpcGroup.make(Ping)
const Live = RpcServer.layer(G).pipe(
  Layer.provide(G.toLayer({ Ping: ({ n }) => Effect.succeed(n + 1) })),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(NodeWorkerRunner.layer)
)
Effect.runFork(Layer.launch(Live))
