import type { Fiber } from "effect"

/** The calls of one listener or contribution that were given up, and run on all the same: each keeps what it holds (references/core BEH-BR-142, 168 and 236). */
export class LeftBehind {
  private running = 0
  /** Whether so many of them still run that no other call is to begin: it could be left behind as well. */
  readonly isFull = (most: number): boolean => this.running >= most
  readonly add = (call: Fiber.Fiber<unknown, unknown>): void => {
    this.running++
    call.addObserver(() => { this.running-- })
  }
}
