// The ids of the extension points whose entries take part in what somebody does with a service: a rule, an implementation, an extension.
// Whoever asks one starts the sleeping plugins that declare something for it first (references/core behaviour 27).

const major = (version: string) => version.split(".", 1)[0]
export const implementationsOf = (service: string, version: string): string => `${service}/implementations@${major(version)}`
/** Without a contract there is no version to tell. */
export const extensionsOf = (service: string, version: string | undefined): string => version === undefined ? `${service}/extensions` : `${service}/extensions@${major(version)}`
export const isTakingPart = (serviceId: string): boolean => /\/(implementations@\d+|extensions(@\d+)?)$/.test(serviceId)

/** On a registry: the id of the extension point that has made it. A copy with another `add` keeps it. */
export const MADE_BY: unique symbol = Symbol.for("@bridger/core/ContributionRegistry.madeBy")
