import { expect, it } from "vitest"
import { blocksOf } from "./guideBlocks.js"

const fence = (info: string, body: string) => `\`\`\`${info}\n${body}\n\`\`\`\n`

it("finds the files of a page, what they print, and what the compiler says without a part", () => {
  const page = `# A page\n\n${fence("ts product", "// a.ts\nexport const x = 1")}${fence("text output of a.ts", "one\ntwo")}${fence("text error without = 1", "bad")}${fence("text", "free")}`
  expect(blocksOf(page)).toEqual({
    files: [{ name: "a.ts", line: 4, source: "// a.ts\nexport const x = 1\n" }],
    outputs: [{ name: "a.ts", line: 8, expected: "one\ntwo" }],
    errors: [{ name: "a.ts", line: 12, expected: "bad", removed: "= 1" }],
    faults: []
  })
})
it("refuses a block that it could not check", () => {
  const page = [["ts product", "// a.ts"], ["ts product", "// a.ts"], ["ts product", "const x = 1"], ["ts", "const x = 1"], ["text output of b.ts", "x"], ["text error without nothing", "x"]]
    .map(([info = "", body = ""]) => fence(info, body)).join("")
  expect(blocksOf(page).faults).toEqual([
    "line 5: a.ts is there twice",
    `line 8: a block has to begin with the name of its file, such as "// main.ts"`,
    "line 11: a `ts` block, which is not checked; write `ts product`",
    "line 14: there is no b.ts above",
    "line 17: the block above has no `nothing`"
  ])
})
it("leaves a page alone that has no such block", () => {
  expect(blocksOf(fence("ts", "// type-checked: not yet")).faults).toEqual([])
})
