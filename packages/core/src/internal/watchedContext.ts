import { Context } from "effect"

/** Tells of each service that is looked up and not there: `Effect.serviceOption` would keep it to itself. */
class Watched extends Map<string, unknown> {
  constructor(entries: Iterable<readonly [string, unknown]>, private readonly missed: (id: string) => void) {
    super()
    for (const [id, service] of entries) this.set(id, service)
  }
  /** A context copies its map, and loses the watch, once it has read from it as often as this. */
  override get size() { return Infinity }
  override get(id: string) {
    if (!this.has(id)) this.missed(id)
    return super.get(id)
  }
}

/**
 * `own` over `inherited`, whose misses `missed` is told of; what it throws is a defect of whoever looks. Only `own` is in the map that
 * watches: Effect copies that map, and the watch is lost, once an entry of it is replaced, as spans and log annotations of `inherited` are.
 * shortcut: it rests on how a context keeps its map; `optional.test.ts` fails when that changes.
 */
export const watchedContext = <Own>(own: Context.Context<Own>, inherited: Context.Context<never>, missed: (id: string) => void): Context.Context<Own> =>
  Context.merge(
    Context.makeUnsafe<Own>(new Watched(own.mapUnsafe, missed), { maxDepth: 1000 }),
    Context.makeUnsafe<never>(new Map([...inherited.mapUnsafe].filter(([id]) => !own.mapUnsafe.has(id)))))
