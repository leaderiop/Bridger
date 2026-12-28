import { Record } from "effect"

/** An absent value leaves no trace in a record. */
export const only = <K extends string, V>(name: K, value: V | undefined) => value === undefined ? {} : Record.singleton(name, value)
