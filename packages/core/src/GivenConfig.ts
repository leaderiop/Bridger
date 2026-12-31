// What `reconfigure` and `replace` are told of the configuration that a plugin gets (references/core behaviour 11).
/** A value of its own, in the encoded form, as `install` takes it. */
export interface OwnConfig<Raw = unknown> { readonly config: Raw; readonly configFrom?: never }
/** Where it comes from in place of that. "source": the source of its realm, by default the host's. "current": what the plugin has now goes on, its own value if it was given one, else the source. */
export interface ConfigFrom<Place extends "source" | "current"> { readonly configFrom: Place; readonly config?: never }
