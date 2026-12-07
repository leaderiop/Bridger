// parent that spawns a long-lived grandchild and prints its pid, then waits
import { spawn } from "node:child_process"
const mode = process.argv[2]
if (mode === "gc") { setInterval(() => {}, 1000) } else {
  const gc = spawn(process.execPath, [new URL(import.meta.url).pathname, "gc"], { stdio: "ignore", detached: false })
  console.log("GC_PID " + gc.pid)
  setInterval(() => {}, 1000)
}
