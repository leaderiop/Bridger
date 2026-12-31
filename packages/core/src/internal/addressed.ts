// What everybody who knows an extension point can say of it, without its name in quotes (references/core BEH-BR-238).
import type { Arrangement } from "../Arrangement.js"
import type { PluginManifest } from "./manifest.js"

export type ManifestEntry = NonNullable<PluginManifest["contributions"]>[number]
export type Declaring = Omit<ManifestEntry, "registry" | "target">
export interface Addressed<A, Declared> {
  /** For `arrange` of `Bridger.make`. */
  readonly arrangement: (arrange: Arrangement<A>["arrange"], options?: Pick<Arrangement<A>, "declared">) => Arrangement<A>
  /** For `contributions` in the manifest of a plugin that may sleep. */
  readonly contribution: (declared: Declared) => ManifestEntry
}
export const addressed = <A>(registry: string): Addressed<A, Declaring> => ({
  arrangement: (arrange, { declared } = {}) => ({ registry, arrange, ...(declared && { declared }) }),
  contribution: (declared) => ({ registry, ...declared })
})
