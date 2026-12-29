// The blocks of a guide that scripts/guides.test.ts checks.

export interface Block {
  /** Of the file: its first line says so. */
  readonly name: string
  /** Of the source, in the page. */
  readonly line: number
  readonly source: string
}
interface Promised { readonly name: string; readonly line: number; readonly expected: string }

const FENCE = /^```(.*)\n([\s\S]*?)^```$/gm

/** `faults`: blocks that nobody would check. A page without `ts product` blocks is not of this check, and has none. */
export const blocksOf = (page: string) => {
  const files: Array<Block> = [], outputs: Array<Promised> = [], errors: Array<Promised & { readonly removed: string }> = [], faults: Array<string> = []
  const fences = [...page.matchAll(FENCE)].map(({ 1: info = "", 2: body = "", index }) => ({ info, body, line: page.slice(0, index).split("\n").length + 1 }))
  if (!fences.some(({ info }) => info === "ts product")) return { files, outputs, errors, faults }
  for (const { body, info, line } of fences) {
    const expected = body.trimEnd(), output = /^text output of (\S+)$/.exec(info)?.[1], removed = /^text error without (.+)$/.exec(info)?.[1], last = files.at(-1)
    if (info === "ts product") {
      const name = /^\/\/ (\S+\.ts)\n/.exec(body)?.[1]
      if (name === undefined) faults.push(`line ${line}: a block has to begin with the name of its file, such as "// main.ts"`)
      else if (files.some((file) => file.name === name)) faults.push(`line ${line}: ${name} is there twice`)
      else files.push({ name, line, source: body })
    } else if (output !== undefined) {
      if (files.some(({ name }) => name === output)) outputs.push({ name: output, line, expected })
      else faults.push(`line ${line}: there is no ${output} above`)
    } else if (removed !== undefined) {
      if (last?.source.includes(removed)) errors.push({ name: last.name, line, expected, removed })
      else faults.push(`line ${line}: the block above has no \`${removed}\``)
    } else if (/^(ts|typescript|tsx)\b/.test(info)) faults.push(`line ${line}: a \`${info}\` block, which is not checked; write \`ts product\``)
  }
  return { files, outputs, errors, faults }
}
