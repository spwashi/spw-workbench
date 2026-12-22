# Plan: reactant-reading

An unfinished line reads as a line with places owed something. Opened on 2026-12-21 to give the work of 2026-12-17 and 18 a home; all of it had already landed. Reopened the same day for one gap, a bracket left open inside a `{ }` body that emptied the body without a word, and closed it in `15701305`. (Card, commits and open questions: `wip.spw`.)

## Goal

A line someone is still writing used to fall back to prose. Now the parser names what it owes: a bracket its close, a key its value, a mark its operand. `readReactant` gathers that in one call, so a host can show where the next piece goes.

## Scope

- **In scope** (landed): open brackets and valueless keys as holes; `readReactant`, `keyAffinity` and pockets; a mark between a name and its bracket; the chain rule; spaced marks; fixity and placement as two axes.
- **In scope** (planned): a slot that fails puts the cursor back, so what is owed is named wherever it is; and a law that a removed bracket is always reported.
- **Out of scope**: which readings enter an edition (`respawn-2027`), receipts per host (`host-receipts`), and the `<…>` slot rules (`brace-slot-reading`).

## Files

```
packages/spw-seed/src/experimental/reactant.ts
packages/spw-seed/src/grammar/expressions.ts
packages/spw-seed/src/grammar/containers.ts        the body that closes empty
packages/spw-seed/src/grammar/seed.ts              where a read is called whole
packages/spw-seed/src/experimental/pivots.ts
docs/theory/spw/fixity-brace-phrases.spw
docs/theory/spw/operators.spw
```

## Commits

Named in `wip.spw`, with hashes. Pull requests 4 to 11 and 13.
