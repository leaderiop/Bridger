# Shared plugins at shutdown

**Verdict: no change to the core.** The application takes its front away before it closes the host. That is one line, and the hosting guide says so. This answers finding 11 of [report 17](../17-example-app-findings.md).

## What goes wrong

A web server that all shops share uses them through `Bridger.Host`. The host knows of no dependency there, and stops all at the same time.

Measured on the order desk, over HTTP. 20 requests are taken before the stop, and their bodies come 100 ms after it, as from a slow phone. Three runs each:

| | answered | 503 |
| --- | --- | --- |
| all at the same time, as it was | 0 of 20, each time | 20 of 20 |
| the front first | 20 of 20, each time | 0 |

Of 16 clients that ask all the time, one on a kept connection and one on a new one also got a 503 in each run before, and none after. 12 to 14 connections are reset when the server stops, either way: a load balancer has to stop sending first.

## The line

```ts
yield* Effect.addFinalizer(() => Effect.catch(host.reconcile("front", [], STOPPING), (error) => Effect.logWarning("…", error)))
```

It comes right after `Bridger.make`, so it runs right before the host closes. An empty list removes what the list "front" has installed. The web server then ends its requests while the shops still run.

If the removal is refused, the warning says so, and the host closes as before.

## What the model says

`SharedShutdown.tla`, by `check.sh`: one request that uses two plugins of a shop, at any moment of the close.

| Who stops when | answers what was taken | always ends |
| --- | --- | --- |
| all at the same time | no | yes |
| first all that require `Bridger.Host` | no | yes |
| the front first, and the host only if that was possible | yes | no |
| the front first, which waits for as long as a request takes | yes | no |
| **the front first, for a limited time, and then the host in any case** | **yes** | **yes** |

"Yes" leaves out a request that needs longer than the front waits, and a removal that is refused.

## Turned down

- **The host finds the fronts itself**, as the plugins that require `Bridger.Host`. A plugin of a shop may require it too, for jobs of its own. It would stop with the front that uses it.
- **The reverse of the order in which plugins came.** A shop that is opened while the front runs would stop before it.
- **A flag in the definition, "stops first".** It would work, and a package with a web server could set it, so that no application has to think of it. But the host would need a second phase of the close, in which it gives services and starts nothing: some 30 places ask today whether it closes. That is much for one line. Look at it again when the first web package is built.

## What the line does not cover

- **`host.shutdown()` by somebody else**, such as an operator's command: only the close of the scope runs it. An application with such a command has to do the same there.
- **A request that needs longer** than the front waits, 5 seconds in the order desk, is cut off.
- **The close may take longer,** by as long as the front needs. That does not count for the limit `timeouts.shutdown`.
- **Retiring one shop** is another matter: the front stays, and answers for a shop that is gone.

## What was built

The line in `examples/order-desk/src/desk.ts`, and two tests in `shop.test.ts`: a request that was taken before the stop gets its answer, and the desk closes also when the front cannot be removed.

## Adopted

With CCR-BR-229: the hosting guide has a section with a program, and BEH-BR-105 says that a use through `Bridger.Host` orders no stop.
