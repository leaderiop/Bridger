# Bridger

## State and waiting

Model what something is doing as one explicit state, so that a reader never has
to combine several fields to find out.

- **One source of truth.** If a phase changes what callers may do or must wait
  for, make it a variant of the status union, not an optional field or flag
  beside it. Two fields must not be able to disagree.
- **Handle each case by name.** Do not fold different states into one expression
  with nested `?:`, `?.` and `??`. Match on the state, and let the compiler check
  that every case is covered.
- **A fallback must mean what it says.** Use `??` only for a real default. When
  there is nothing to wait for, return `Effect.void`; never wait on an unrelated
  signal because it happens to be done already.
- **Every wait must visibly end.** The code should show who completes the signal.
  If that depends on an invariant from elsewhere, enforce it there or state it in
  a one-line comment.
- **Keep "it is over" apart from "how it went".** A signal that others only wait
  on cannot fail. Give the result to the caller who asked for it. Needing
  `Effect.exit` or `Effect.ignore` just to wait is a sign that they are mixed.

Example of what to avoid:

```ts
yield* child.retrying
  ? Effect.exit(Deferred.await(child.retrying))
  : Deferred.await(runOf(child)?.ended ?? closeBegun)
```

It hides three states, drops an error, and uses `closeBegun` to mean "do not wait".

Before you finish a change, reread each conditional and each wait you added. If
one needs an explanation to be understood, fix the model first; add a comment
only if the model is already right.

## Asking about state

A question about state has one answer, in one named function. Callers ask the
question; they do not work it out again from the fields.

- **Search before you write a check.** Before comparing `status.state`, `phase`
  or the identity of a run, look for a helper that already answers the question
  (`isOver`, `runOf`, `buildOf`). If one nearly fits, use it and add only the
  difference.
- **Name the question, not the fields.** If no helper fits and the check combines
  two or more facts, or a condition or wait is needed twice, extract a function
  named after what the caller wants to know. Put it next to the type it reads.
- **Switch over every state inside the helper.** List all cases with no
  `default`, so that the compiler reports a new state that nobody handled.
- **When you add or split a state or phase, review every existing check.** Search
  for each comparison with the old state and decide whether it should include the
  new one. The compiler does not find these: `state === "starting"` still
  compiles after `starting` gains a phase.
- **Say why a condition is there if its name does not.** Give an extra flag a
  one-line comment with the reason, or a name that carries it.
- **Similar checks that differ are suspicious.** Find out whether the difference
  is intended. If it is, say so in a comment. If it is not, fix it and add a test
  for the case where they disagreed.

Example of what to avoid:

```ts
const { registration, running } = owner, { state } = registration.status
return (state === "active" || (state === "starting" && !running.signal))
  && runOf(registration) === running
```

It repeats most of `isOver`, but misses that a `starting` run may already be
`clearing` after a failed build. Better:

```ts
return !isOver(owner) && !running.signal // reported broken: it will be stopped
```

Before you finish a change, search the diff for new comparisons with a state or
phase, and check each one against these rules.
