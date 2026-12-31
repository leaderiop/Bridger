/** Begins the id of the way to an optional service. */
export const OPTIONAL = "@bridger/core/Plugin.Optional:"
/** Why a build may not have the service with this key, which it asked for all the same. */
export const undeclared = (key: string): string => key.startsWith(OPTIONAL)
  ? `uses ${key.slice(OPTIONAL.length)}, which its definition does not list in \`optional\`` : `uses ${key}, which its definition does not require`
/** A plugin looked in its context for a service that it lists in `optional`. Thrown where it looked. */
export class OptionalLookup extends Error {
  constructor(pluginId: string, serviceId: string) {
    super(`plugin ${pluginId} looks for ${serviceId} in its context, where an optional service never is: use \`yield* Plugin.Optional(key)\``)
  }
}
