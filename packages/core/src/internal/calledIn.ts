import { Context } from "effect"
import { DEFAULT } from "../Snapshot.js"

/** The realm whose services the application's own code was given last, with `use` of its handle. */
export const CalledIn = Context.Reference<string>("@bridger/core/internal/CalledIn", { defaultValue: () => DEFAULT })
