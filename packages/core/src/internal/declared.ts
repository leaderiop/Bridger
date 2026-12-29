import { Context } from "effect"
import { described } from "../Contract.js"
import type { LISTS, PluginManifest, Ref } from "./manifest.js"

const keyOf = ({ methods = [], range, serviceId, version }: Ref): Context.Key<unknown, unknown> => {
  if (version === undefined) return Context.Service<unknown, unknown>(serviceId)
  const contract = described(serviceId, version, methods)
  return range === undefined ? contract : contract.range(range)
}
/** The keys of a sound manifest, with the versions that it says, for all that is decided without the code. */
export const declaredIn = ({ optional = [], provides, requires }: PluginManifest): { readonly [K in (typeof LISTS)[number]]: ReadonlyArray<Context.Key<unknown, unknown>> } =>
  ({ provides: provides.map(keyOf), requires: requires.map(keyOf), optional: optional.map(keyOf) })
