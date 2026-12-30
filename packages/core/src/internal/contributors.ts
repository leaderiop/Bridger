import type { Owner } from "../Registration.js"

/** On whose behalf each entry of a registry was added. Nobody outside learns that: an entry's `owner` is only a name. */
export const contributors = new WeakMap<object, Owner>()
/** The registry that `forRealm` made each reader for, and the realm. */
export const readers = new WeakMap<object, { readonly registry: object; readonly realm: string }>()
