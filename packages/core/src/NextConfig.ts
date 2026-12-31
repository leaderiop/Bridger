// The next configuration of a plugin, as `replace` and `reconfigure` take it (references/core behaviour 11).
/** Where the next configuration of a plugin comes from: a value of its own, in the encoded form, or the source of its realm, by default the host's. */
export type NextConfig<Raw = unknown> = { readonly from: "value"; readonly value: Raw } | { readonly from: "source" }
export const NextConfig: { readonly value: <Raw>(value: Raw) => NextConfig<Raw>; readonly source: NextConfig<never> } = {
  value: (value) => ({ from: "value", value }),
  source: { from: "source" }
}
