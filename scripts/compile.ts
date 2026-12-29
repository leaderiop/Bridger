// Type-checks sources that are not on disk as if they were files of this repository, and says what the compiler says of them.
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")

export interface CompileError {
  readonly file: string
  /** From 1. */
  readonly line: number
  /** As `tsc` prints it: the first line, and the explanation indented below. */
  readonly message: string
}

/** `files`: path from the root of the repository to source. The options are those of `tsconfig.test.json`. Errors elsewhere count too. */
export const compile = (files: Readonly<Record<string, string>>): ReadonlyArray<CompileError> => {
  const virtual = new Map(Object.entries(files).map(([path, source]) => [resolve(root, path), source]))
  const { options, errors } = ts.parseJsonConfigFileContent(ts.readConfigFile(resolve(root, "tsconfig.test.json"), (path) => ts.sys.readFile(path)).config, ts.sys, root)
  const host = ts.createCompilerHost(options)
  const readFile = (path: string) => virtual.get(path) ?? ts.sys.readFile(path)
  const program = ts.createProgram([...virtual.keys()], options, {
    ...host,
    readFile,
    directoryExists: (path) => ts.sys.directoryExists(path) || [...virtual.keys()].some((file) => file.startsWith(`${path}/`)),
    fileExists: (path) => virtual.has(path) || ts.sys.fileExists(path),
    getSourceFile: (path, target) => {
      const source = readFile(path)
      return source === undefined ? undefined : ts.createSourceFile(path, source, target)
    }
  })
  return [...errors, ...ts.getPreEmitDiagnostics(program)].map(({ file, start, messageText }) => ({
    file: file === undefined ? "" : file.fileName.slice(root.length + 1),
    line: file === undefined || start === undefined ? 0 : file.getLineAndCharacterOfPosition(start).line + 1,
    message: ts.flattenDiagnosticMessageText(messageText, "\n")
  }))
}
