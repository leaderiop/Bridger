// The next configuration of a plugin, as `replace` and `reconfigure` take it (references/core behaviour 11).
/** Where the next configuration of a plugin comes from: a value of its own, in the encoded form, or the source of its realm, by default the host's. */
export type NextConfig<Raw = unknown> = { readonly from: "value"; readonly value: Raw } | { readonly from: "source" }
/** What the plugin has now goes on, for a `replace`: its own value, if it was given one, else the source. */
export interface KeptConfig { readonly from: "current" }
export const NextConfig: {
  readonly value: <Raw>(value: Raw) => NextConfig<Raw>
  readonly source: NextConfig<never>
  /** It has to fit the schema of the new definition: that is checked before anything stops. */
  readonly current: KeptConfig
} = {
  value: (value) => ({ from: "value", value }),
  source: { from: "source" },
  current: { from: "current" }
}
