import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer, Path } from "effect"
import { Digest } from "effect/crypto"

const files = Layer.merge(NodeServices.layer, Digest.layerWebCrypto)

/** Of the file that a plugin is in: a plan tells two codes of one version apart only by it. It runs here, as a definition is made while its module loads. */
// shortcut: it does not cover what the file imports. Take the digest of the bundle once there is one.
export const digestOf = (moduleUrl: string): Promise<string> => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem, path = yield* Path.Path, digest = yield* Digest.Digest
  const code = yield* fs.readFile(yield* path.fromFileUrl(new URL(moduleUrl)))
  return `sha256:${yield* digest.digestHex(Digest.sha256, code)}`
}).pipe(Effect.provide(files), Effect.runPromise)
