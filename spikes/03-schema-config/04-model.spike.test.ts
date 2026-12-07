import { describe, it, expect } from "vitest"
import { Schema, Redacted, Exit } from "effect"
import { Model } from "effect/schema"

const TaskId = Schema.Number.pipe(Schema.brand("TaskId"))
class Task extends Model.Class<Task>("Task")({
  id: Model.GeneratedByDb(TaskId),
  title: Schema.String,
  apiKey: Model.Sensitive(Schema.Redacted(Schema.String)),
  createdAt: Model.DateTimeInsertFromDate,
  updatedAt: Model.DateTimeUpdateFromDate
}) {}

const keys = (s: any) => Object.keys(s.fields).sort()

describe("SPK-03-04 Model / VariantSchema", () => {
  it("SPK-03-04a: one declaration yields six variants with the expected field sets", () => {
    console.log("[04a] select", keys(Task), "insert", keys(Task.insert), "update", keys(Task.update), "json", keys(Task.json), "jsonCreate", keys(Task.jsonCreate), "jsonUpdate", keys(Task.jsonUpdate))
    expect(keys(Task)).toEqual(["apiKey", "createdAt", "id", "title", "updatedAt"])
    expect(keys(Task.insert)).toEqual(["apiKey", "createdAt", "title", "updatedAt"]) // GeneratedByDb id omitted
    // characterization: GeneratedByDb id is ALSO absent from update (key for WHERE must come from the repository, not the payload)
    expect(keys(Task.update)).not.toContain("id")
  })

  it("SPK-03-04b: Sensitive is kept in database variants and excluded from every JSON variant", () => {
    for (const v of [Task.json, Task.jsonCreate, Task.jsonUpdate]) expect(keys(v)).not.toContain("apiKey")
    for (const v of [Task, Task.insert, Task.update]) expect(keys(v)).toContain("apiKey")
  })

  it("SPK-03-04c: GeneratedByDb id is absent from insert and jsonCreate, present in select/json", () => {
    expect(keys(Task.insert)).not.toContain("id")
    expect(keys(Task.jsonCreate)).not.toContain("id")
    expect(keys(Task.json)).toContain("id")
  })

  it("SPK-03-04d: Sensitive(Schema.Redacted(String)) does NOT accept a raw DB string (needs RedactedFromValue); decoded value does not leak", () => {
    const row = { id: 1, title: "t", apiKey: "sek", createdAt: new Date(0), updatedAt: new Date(0) }
    expect(Exit.isFailure(Schema.decodeUnknownExit(Task as any)(row))).toBe(true) // raw string rejected: "Expected Redacted"
    class Task2 extends Model.Class<Task2>("Task2")({ apiKey: Model.Sensitive(Schema.RedactedFromValue(Schema.String)) }) {}
    const t = Schema.decodeUnknownSync(Task2 as any)({ apiKey: "sek" }) as any
    expect(Redacted.isRedacted(t.apiKey)).toBe(true)
    expect(JSON.stringify(t.apiKey)).not.toContain("sek")
    expect(String(t.apiKey)).not.toContain("sek")
  })

  it("SPK-03-04e: a plugin extends the model by re-spreading Model.fields(Task) into a new Class (static composition works)", () => {
    class PlannedTask extends Model.Class<PlannedTask>("PlannedTask")({
      ...Model.fields(Task),
      "planning.dueDate": Schema.optionalKey(Schema.String),
      "planning.cost": Model.Sensitive(Schema.Number) // plugin-contributed sensitive field
    }) {}
    expect(keys(PlannedTask)).toEqual(expect.arrayContaining(["title", "planning.dueDate", "planning.cost"]))
    expect(keys(PlannedTask.json)).not.toContain("planning.cost")
    expect(keys(PlannedTask.json)).toContain("planning.dueDate")
    // the base Task class itself is NOT mutated (no hot extension)
    expect(keys(Task)).not.toContain("planning.dueDate")
  })

  it("SPK-03-04f: Model.Struct (no class) builds the same variants without a class identity; extract picks a variant at runtime from a dynamic field set", () => {
    const dynamicFields: Record<string, any> = { id: Model.GeneratedByDb(Schema.Number), title: Schema.String }
    // runtime-built field map from 'plugins' - the plugin registry would do this
    dynamicFields["ext.note"] = Schema.optionalKey(Schema.String)
    const S = Model.Struct(dynamicFields as any)
    const insert: any = Model.extract(S as any, "insert")
    expect(Object.keys(insert.fields).sort()).toEqual(["ext.note", "title"])
  })

  it("SPK-03-04g: fieldEvolve can tighten ONE variant of an existing field (e.g. plugin adds a check on insert only)", () => {
    const Title = Model.fieldEvolve(Schema.String, { insert: (s: any) => s.check(Schema.isMinLength(3)) } as any)
    class T2 extends Model.Class<T2>("T2")({ title: Title }) {}
    expect(Exit.isFailure(Schema.decodeUnknownExit(T2.insert as any)({ title: "ab" }))).toBe(true)
    expect(Exit.isSuccess(Schema.decodeUnknownExit(T2 as any)({ title: "ab" }))).toBe(true) // select unaffected
  })

  it("SPK-03-04h: fieldEvolve on a field of an EXISTING Model's fields map replaces that one field (plugin 'extends' a field it does not own, no ownership guard)", () => {
    const f: any = Model.fields(Task)
    const evolved = { ...f, title: Model.fieldEvolve(f.title, { insert: (s: any) => s.check(Schema.isMinLength(5)) } as any) }
    class T3 extends Model.Class<T3>("T3")(evolved) {}
    expect(Exit.isFailure(Schema.decodeUnknownExit(T3.insert as any)({ title: "abcd", apiKey: Redacted.make("k"), createdAt: new Date(0), updatedAt: new Date(0) }))).toBe(true)
    expect(Exit.isSuccess(Schema.decodeUnknownExit(T3.insert as any)({ title: "abcde", apiKey: Redacted.make("k"), createdAt: new Date(0), updatedAt: new Date(0) }))).toBe(true) // positive control
    // nothing prevents replacing/dropping an owner's field: field ownership is Bridger's job
    const dropped = { ...f }; delete dropped.title
    class T4 extends Model.Class<T4>("T4")(dropped) {}
    expect(keys(T4)).not.toContain("title")
  })

  it("SPK-03-04i: duplicate/colliding field name from two plugins: last spread wins silently", () => {
    const a = { x: Schema.String }, b = { x: Schema.Number }
    class C extends Model.Class<C>("C")({ ...a, ...b }) {}
    expect(Schema.decodeUnknownExit(C as any)({ x: 1 })._tag).toBe("Success")
    expect(Schema.decodeUnknownExit(C as any)({ x: "s" })._tag).toBe("Failure")
  })
})
