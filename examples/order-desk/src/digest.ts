import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

/** Of the file that a plugin is in: a plan tells two codes of one version apart only by it. */
// shortcut: it does not cover what the file imports. Take the digest of the bundle once there is one.
export const digestOf = (moduleUrl: string): string => `sha256:${createHash("sha256").update(readFileSync(fileURLToPath(moduleUrl))).digest("hex")}`
