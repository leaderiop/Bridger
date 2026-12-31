// The identity that code of a plugin runs under (references/core BEH-BR-257). `Principal` gives it out and checks it.
import { Context, Option, type Brand } from "effect"
import type { PrincipalRef } from "../Snapshot.js"

/** One run of one plugin, for as long as that lasts. Only the host makes one: a copy of it names the same plugin and proves nothing. */
export interface PluginPrincipal extends PrincipalRef, Brand.Brand<"@bridger/core/PluginPrincipal"> {}

/** Whoever provides something here by its name is found out when it is read. So this is not exported, and only `Principal` reads it. */
export const Carried = Context.Reference<Option.Option<PluginPrincipal>>("@bridger/core/CurrentPlugin", { defaultValue: Option.none })
