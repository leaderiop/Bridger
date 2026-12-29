// What records say of a change to the configuration (BEH-BR-197), as plain data: without a host, a port or a value that leaves.
import { expect, it } from "vitest"
import { changesBetween, fieldsOf, takenBack } from "../src/ConfigFingerprinter.js"

it("BEH-BR-197: a change names the fields that differ, at any depth, and \"\" for a value without fields", () => {
  const before = { port: 1, db: { host: "x", pool: 1 }, hosts: ["a", "b"] }
  expect(changesBetween(before, { ...before })).toEqual([])
  expect(changesBetween(before, { port: 1, db: { host: "x", pool: 9 }, hosts: ["a", "c"], more: true })).toEqual([{ path: "db.pool", value: 9 }, { path: "hosts.1", value: "c" }, { path: "more", value: true }])
  expect(changesBetween(before, { port: 1, hosts: ["a", "b"] })).toEqual([{ path: "db", value: undefined }])
  expect(changesBetween("old", "new")).toEqual([{ path: "", value: "new" }])
})

it("BEH-BR-197: what `install` brings is named by its top fields alone; what is no object has none", () => {
  expect(fieldsOf({ port: "2", db: { pool: 1 } })).toEqual([{ path: "port", value: "2" }, { path: "db", value: { pool: 1 } }])
  for (const raw of ["text", ["x"], null, undefined]) expect(fieldsOf(raw)).toEqual([])
})

it("BEH-BR-197: a dropped change names its own fields, with the fingerprints of the override that stays", () => {
  const stays = { paths: ["a", "b"], fingerprints: [{ path: "a", fingerprint: "old" }, { path: "b", fingerprint: "other" }] }
  expect(takenBack({ paths: ["a"], fingerprints: [{ path: "a", fingerprint: "new" }] }, stays)).toEqual({ paths: ["a"], fingerprints: [{ path: "a", fingerprint: "old" }] })
  expect(takenBack({ paths: ["c"] }, stays)).toEqual({ paths: ["c"] })
  expect(takenBack({ paths: ["c"] }, undefined)).toEqual({ paths: ["c"] })
  expect(takenBack(undefined, stays)).toBeUndefined()
})
