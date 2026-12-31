// What a stop goes under is tied to its phase: only the stop of a call can still be undone (BEH-BR-074).
import { expect, test } from "tstyche"
import { become, canReturn, type Drive, type Flight, isParked, type Registration, type Status, type Stopping } from "../../src/Registration.js"
import type { Locked } from "../../src/Revisions.js"

declare const lock: Locked, r: Registration, stopping: Stopping, status: Status, drive: Drive, flight: Flight

test("a stop that can be undone goes under a call", () => {
  become(lock, r, { ...stopping, phase: "draining", drive: flight })
  become(lock, r, { ...stopping, phase: "parked", drive: flight })
  // @ts-expect-error is not assignable
  become(lock, r, { ...stopping, phase: "draining", drive })
  // @ts-expect-error is not assignable
  become(lock, r, { ...stopping, phase: "parked", drive })
  if (canReturn(status)) expect(status.drive).type.toBe<Flight>()
  if (isParked(status)) expect(status.drive).type.toBe<Flight>()
})
test("one that can not be goes under anything", () => {
  become(lock, r, { ...stopping, phase: "ending", drive })
  become(lock, r, { ...stopping, phase: "closing", drive: flight })
})
test("another drive that takes a stop over says what phase it is in then", () => {
  become(lock, r, { ...stopping, drive: flight })
  // @ts-expect-error is not assignable
  become(lock, r, { ...stopping, drive })
  // @ts-expect-error is not assignable
  if (stopping.phase !== "closing") become(lock, r, { ...stopping, drive })
  if (stopping.phase === "closing") become(lock, r, { ...stopping, drive })
})
test("one that is final does not drain again under what it had", () => {
  // @ts-expect-error is not assignable
  if (stopping.phase === "ending") become(lock, r, { ...stopping, phase: "draining" })
})
