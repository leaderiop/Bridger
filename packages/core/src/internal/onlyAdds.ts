import type { Schema } from "effect"

/** A JSON Schema without what is said for people. */
export interface Shape { readonly schema: Schema.Json; readonly definitions: Schema.JsonObject }
/** Where it stands, which decides what a later version may add: an optional field to a payload, any field to a success, nothing else. */
export type Place = "payload" | "success" | "elsewhere"

const isObject = (x: Schema.Json | undefined): x is Schema.JsonObject => typeof x === "object" && x !== null && !Array.isArray(x)
const isArray = (x: Schema.Json | undefined): x is ReadonlyArray<Schema.Json> => Array.isArray(x)
/** Within these stand schemas of the same place. What is within any other word must stay as it is. */
const INNER = new Set(["items", "prefixItems", "anyOf", "oneOf", "allOf", "additionalProperties"])
/** Effect writes a struct without fields as "anything but null". */
const asStruct = (x: Schema.JsonObject): Schema.JsonObject => JSON.stringify(x) === `{"not":{"type":"null"}}` ? { type: "object", additionalProperties: true } : x
const fieldsOf = ({ additionalProperties, properties, required }: Schema.JsonObject) => ({
  fields: isObject(properties) ? properties : {}, required: new Set(isArray(required) ? required : []), isOpen: additionalProperties === true
})
/** The definition that `ref` names, as "#/$defs/Name" with JSON Pointer escapes. */
const targetOf = (ref: string, definitions: Schema.JsonObject): Schema.Json | undefined => definitions[ref.slice(ref.lastIndexOf("/") + 1).replaceAll("~1", "/").replaceAll("~0", "~")]

/** Whether `newer` is `older` with nothing changed but what its place lets a later version add. In doubt it is not. */
export const onlyAdds = (older: Shape, newer: Shape, place: Place): boolean => {
  const seen = new Set<string>()
  const fits = (a: Schema.Json | undefined, b: Schema.Json | undefined, at: Place): boolean => {
    if (isArray(a) && isArray(b)) return a.length === b.length && a.every((x, i) => fits(x, b[i], at))
    if (!isObject(a) || !isObject(b)) return a !== undefined && a === b
    if (typeof a.$ref === "string" || typeof b.$ref === "string") {
      // A schema can contain itself. A pair that is being compared already decides nothing more.
      const pair = JSON.stringify([a, b, at])
      if (seen.has(pair)) return true
      seen.add(pair)
      return fits(typeof a.$ref === "string" ? targetOf(a.$ref, older.definitions) : a, typeof b.$ref === "string" ? targetOf(b.$ref, newer.definitions) : b, at)
    }
    const [x, y] = [asStruct(a), asStruct(b)]
    const words = new Set([...Object.keys(x), ...Object.keys(y)].filter((word) => word !== "properties" && word !== "required"))
    return Array.from(words).every((word) => fits(x[word], y[word], INNER.has(word) ? at : "elsewhere")) && fieldsFit(x, y, at)
  }
  const fieldsFit = (a: Schema.JsonObject, b: Schema.JsonObject, at: Place): boolean => {
    const [was, is] = [fieldsOf(a), fieldsOf(b)]
    const mayAdd = (name: string) => {
      switch (at) {
        case "payload": return is.isOpen && !is.required.has(name)
        case "success": return is.isOpen
        case "elsewhere": return false
      }
    }
    return Object.entries(was.fields).every(([name, field]) => Object.hasOwn(is.fields, name) && was.required.has(name) === is.required.has(name) && fits(field, is.fields[name], at))
      && Object.keys(is.fields).every((name) => Object.hasOwn(was.fields, name) || mayAdd(name))
  }
  return fits(older.schema, newer.schema, place)
}
