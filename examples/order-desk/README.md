# Order desk

> **Do not expose this.** It has no login: whoever can reach the port can do everything. It listens on
> 127.0.0.1 alone.

Two shops, `north` and `south`, in one process, built on `@bridger/core`. It shows how the parts of the core
work together in a program that runs, and it is a test of their API from the outside. It is no product.

## Start it

From the root of the repository, with Node 22.18 or later:

```sh
pnpm install
pnpm typecheck                        # builds packages/core, which the example uses as it is built
pnpm --dir examples/order-desk start  # until Ctrl+C
```

`DESK_PORT` says another port than 8080, and `DESK_DIRECTORY` another place for the databases than `data`.

## Try it

With the desk running, in another terminal in `examples/order-desk`. A test runs all of this and compares the answers.

Ada puts a lamp into her basket. It is too small an order for the shop in the north, and she adds a chair:

```sh walkthrough
$ curl -s -X PUT localhost:8080/shops/north/baskets/ada/lamp -H 'content-type: application/json' -d '{"quantity":1}'
{"lamp":1}
$ curl -s -X POST localhost:8080/shops/north/orders -H 'content-type: application/json' -d '{"customer":"ada","destination":"home"}'
{"reasons":["order for 3000 cents at least"]}
$ curl -s -X PUT localhost:8080/shops/north/baskets/ada/chair -H 'content-type: application/json' -d '{"quantity":1}'
{"lamp":1,"chair":1}
```

Meanwhile Eve, an operator, wants version 2.0.0 of the basket, which forgets those that nobody uses. She tries it out, and
Bob approves it:

```sh walkthrough
$ curl -s -X POST localhost:8080/operator/shops/north/changes -H 'x-user: eve' -H 'content-type: application/json' -d @north-basket-2.0.0.json | grep -o '"progress".*'
"progress":{"state":"waiting"}}
$ curl -s -X POST localhost:8080/operator/changes/change-1/rehearse -H 'x-user: eve'
{"ran":true}
$ curl -s -X POST localhost:8080/operator/changes/change-1/approve -H 'x-user: eve'
{"reasons":["somebody else has to approve what you or your agent have asked for"]}
$ curl -s -X POST localhost:8080/operator/changes/change-1/approve -H 'x-user: bob' | grep -o '"progress".*'
"progress":{"state":"approved","approvedBy":{"id":"bob","kind":"user"}}}
$ curl -s -X POST localhost:8080/operator/changes/change-1/apply -H 'x-user: eve' | grep -o '"progress".*'
"progress":{"state":"applied","approvedBy":{"id":"bob","kind":"user"},"appliedBy":{"id":"eve","kind":"user"}}}
```

Ada's basket was in memory, and the new version has it from the old one:

```sh walkthrough
$ curl -s localhost:8080/shops/north/baskets/ada
{"lamp":1,"chair":1}
$ curl -s -X POST localhost:8080/shops/north/orders -H 'content-type: application/json' -d '{"customer":"ada","destination":"home"}'
{"id":1,"customer":"ada","destination":"home","itemsCents":6800,"carrier":"courier","shippingCents":1000,"lines":{"lamp":1,"chair":1}}
```

Version 2.1.0 does not start. A rehearsal says so before any customer notices:

```sh walkthrough
$ curl -s -X POST localhost:8080/operator/shops/north/changes -H 'x-user: eve' -H 'content-type: application/json' -d @north-basket-2.1.0.json | grep -o '"progress".*'
"progress":{"state":"waiting"}}
$ curl -s -X POST localhost:8080/operator/changes/change-2/rehearse -H 'x-user: eve' | grep -o 'the basket has no room' | head -1
the basket has no room
```

Applied all the same, it would be taken back, and the shop would go on with 2.0.0. **The open baskets would be lost:** the
state that a plugin hands on is not kept for the way back.

## Change a shop

What a shop runs is a list: `GET /operator/shops/south` shows it. A change is a new list. Somebody asks for it, somebody
else approves it, and then it is applied as planned or not at all:

| Request | Answer |
| ------- | ------ |
| `POST /operator/shops/south/changes` with `{"reason": …, "entries": […]}` | the change, with its plan |
| `POST /operator/changes/change-1/rehearse` | whether all of it runs, tried in a realm of its own with an empty database |
| `POST /operator/changes/change-1/approve` | refused for whoever asked, and for agents |
| `POST /operator/changes/change-1/apply` | what has come of it: `applied`, `stale` or `failed` |

The header `x-user` says who asks, and `x-agent` that it is an agent of theirs. Nobody checks either.

## Where to look

| File | What it shows |
| ---- | ------------- |
| `src/contracts.ts` | services, a contract, a rule and an event: all that the plugins know of each other |
| `src/plugins/` | the plugins, one file each |
| `src/shops.ts` | a realm for each shop, and the list that it begins with |
| `src/desk.ts` | the host, and a `Broker` that chooses a carrier by shop and destination |
| `src/changes.ts` | a change from request to result, and the gate that lets nothing else through |
| `src/ledger.ts` | what outlives the process: lists, changes and the audit trail |
| `src/catalog.ts` | from a list kept as data to one that the host takes |
| `src/http.ts`, `src/operators.ts` | requests, and what a customer is told when something fails |
