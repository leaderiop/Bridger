import { Effect, Option } from "effect"
import { HostLink } from "../HostLink.js"

/** Starts whoever sleeps and declares something for that registry in the realm of the call. A closing host starts nobody, and what is there still answers. */
export const contributorsUp = (registry: string): Effect.Effect<void> => Effect.flatMap(HostLink.reference, Option.match({
  onNone: () => Effect.void,
  onSome: (link) => Effect.catchTag(link.awaitContributors(registry), "HostClosed", () => Effect.void)
}))
