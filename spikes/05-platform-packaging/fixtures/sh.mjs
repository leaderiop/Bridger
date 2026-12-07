// echo env + stdin, then optional behaviour
import { readFileSync, writeFileSync } from "node:fs"
const mode = process.argv[2]
if (mode === "echo") { process.stdin.pipe(process.stdout) }
else if (mode === "env") { console.log(process.env.SECRET_TOKEN ?? "<unset>", process.env.PATH ? "PATH" : "NOPATH") }
else if (mode === "ignoreterm") { process.on("SIGTERM", () => console.log("GOT_TERM")); console.log("READY"); setInterval(() => {}, 1000) }
else if (mode === "sandbox") {
  // untrusted code: does the process have fs and network?
  const target = process.argv[3]
  writeFileSync(target, "pwned"); 
  console.log("READ_ETC", readFileSync("/etc/hosts", "utf8").length > 0)
  const s = await fetch("http://127.0.0.1:" + process.argv[4]).then(r => r.text()).catch(e => "ERR " + e.message)
  console.log("NET", s)
}
