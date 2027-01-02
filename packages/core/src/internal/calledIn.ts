import { Context } from "effect"

/** The realm whose handle was used last, for as long as the same one acts: each change of who acts leaves it out. Nothing where nobody has named one. */
export const CalledIn = Context.Reference<string | undefined>("@bridger/core/internal/CalledIn", { defaultValue: () => undefined })
