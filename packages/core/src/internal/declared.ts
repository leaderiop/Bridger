import { Context } from "effect"
import { described } from "../Contract.js"
import type { LISTS, PluginManifest, Ref } from "./manifest.js"

const keyOf = ({ methods = [], range, schemas, serviceId, sometimes = [], version }: Ref): Context.Key<unknown, unknown> => {
  if (version === undefined) return Context.Service<unknown, unknown>(serviceId)
  const contract = described(serviceId, version, methods, schemas)
  return range === undefined ? contract : contract.range(range, { sometimes })
}
/** The keys of a sound manifest, with the versions that it says, for all that is decided without the code. */
export const declaredIn = ({ optional = [], provides, requires }: PluginManifest): { readonly [K in (typeof LISTS)[number]]: ReadonlyArray<Context.Key<unknown, unknown>> } =>
  ({ provides: provides.map(keyOf), requires: requires.map(keyOf), optional: optional.map(keyOf) })
