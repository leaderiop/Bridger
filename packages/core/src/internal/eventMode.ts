/** How an event is dispatched. Its key fixes it, so that no listener waits for a style that nobody uses. */
export type EventMode = "emit" | "parallel" | "check" | "ask" | "waterfall"
