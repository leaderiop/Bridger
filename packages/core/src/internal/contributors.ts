import type { Owner } from "../Registration.js"

/** On whose behalf each entry of a registry was added. Nobody outside learns that: an entry's `owner` is only a name. */
export const contributors = new WeakMap<object, Owner>()
