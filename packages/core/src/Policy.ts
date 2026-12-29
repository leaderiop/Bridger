// What an installation imposes on a plugin and on all that it mounts (references/core BEH-BR-260 and 263).
import type { MandatoryInterceptions } from "./Interception.js"

export interface InstallPolicy {
  /** Around the services that this plugin and those that it mounts get, whatever else wraps them. Nothing takes them away but the removal of the plugin. */
  readonly mandatoryInterceptions?: MandatoryInterceptions
  /** Whether the plugin may mount others. Default true. For one that is mounted it can only take away what its parent may. */
  readonly allowChildren?: boolean
}
/** Fixed for as long as the plugin is installed. */
export interface Policy extends Required<InstallPolicy> {}
/** Of what nobody has mounted. */
export const UNBOUND: Policy = { mandatoryInterceptions: [], allowChildren: true }
/** That of a plugin which `parent` mounts: it can add to its parent's, and take nothing away. A parent that allows no children mounts none. */
export const policyWithin = (parent: Policy, { allowChildren = true, mandatoryInterceptions = [] }: InstallPolicy): Policy => ({ mandatoryInterceptions: [...parent.mandatoryInterceptions, ...mandatoryInterceptions], allowChildren })
