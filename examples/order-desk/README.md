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

## Buy something

```sh
curl -X PUT localhost:8080/shops/north/baskets/ada/chair -H 'content-type: application/json' -d '{"quantity":1}'
curl -X POST localhost:8080/shops/north/orders -H 'content-type: application/json' -d '{"customer":"ada","destination":"home"}'
curl localhost:8080/shops/north/receipts
```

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
