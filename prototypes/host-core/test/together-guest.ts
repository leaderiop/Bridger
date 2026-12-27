// The supplier's plugin in `together.test.ts`: runs in a locked process, prices an order and places it through the host.
import { serveContract } from "../src/sdk.js"
import { serveProcess } from "../src/process-guest.js"

const schema = { payload: true, success: true, error: true } as never
let asked = 0
export default serveProcess(serveContract(
  { serviceId: "example/Supplier@1", version: "1.0.0", schemas: { quote: schema, order: schema } },
  {
    quote: (o: { boxes: number; dieEvery: number }) => { if (o.dieEvery > 0 && ++asked % o.dieEvery === 0) process.exit(3); return o.boxes * 700 },
    order: async (o: { id: string; url: string }, ctx) => {
      const net = ctx.client({ serviceId: "@bridger/remote/Outbound@1", methods: ["request"] }) as any
      return (await net.request({ method: "POST", url: o.url, headers: { "content-type": "application/json", "idempotency-key": o.id }, body: JSON.stringify({ id: o.id }) })).status
    }
  },
  { requested: [{ serviceId: "@bridger/remote/Outbound@1", methods: ["request"] }] }
))
