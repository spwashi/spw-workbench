# Plan: mark-effects

What each of the twelve marks does to a thing, found by running lines and kept in one table. Opened on 2026-12-21, the longest night, with a page that lets a visitor hold a word and send it through marks. (Card, commits and open questions: `wip.spw`.)

## Goal

`act-chains.spw` proposes what each mark does. `act-chains-today.spw` records how the parser reads every pair. Nothing records what the runtime answers, so a claim about a mark goes stale without anyone seeing it: 3 of 14 recorded claims had, eight days after the change that moved them.

This plan adds the missing table. A hover, a game, a rule card and a theory page can then read one source, and a runtime change shows as a diff.

## Scope

- **In scope**: a generated table of what each mark answers and writes; a test that nine short rules still call every line; a way to print one line's answer from the CLI; the page.
- **Out of scope**: what a mark should mean (`interpretation-trials`), what it is called (`audit-ui-data-models`), and the open bracket that goes unsaid (`reactant-reading`).

## What is known

Counts and lines are in the journal entry `2026-12-21-longest-night`. In short:

- An arrow line and nested braces answer alike, in 67,860 lines of one to four marks.
- On a held thing the twelve marks are all different. On a plain word `!` looks like `.` and `*` looks like `=`, so a demonstration should start from something held.
- Nine rules call every line of one to four marks, 22,620 of them.
- Swapping two marks changes the answer in 17 of 66 pairs on a plain word and 23 on a held one.
- One turned mark reaches further the nearer it is to the end: on four marks, the last moves the answer 75% of the time and the first 47%.
- Of the 144 ways to send a held word through two marks, 20 give the word back, 3 answer nothing and 1 answers 1. The page asks for all three.

## Files

```
scripts/analyzers/mark-effects.ts                 the table, as act-chain-table.ts does for the parser
docs/theory/spw/mark-effects-today.spw            the generated table
packages/spw-runtime/src/interpreter/             the rules test, beside operator-combinations.test.ts
packages/spw-cli/src/commands.ts                  one way to print a line's answer
.agents/plans/mark-effects/longest-night.html     the page's source
```

## The page

`longest-night.html` needs the reader and the runtime beside it as `spw.js`. From the repository root:

```bash
mkdir -p dist/longest-night
cp .agents/plans/mark-effects/longest-night.html dist/longest-night/index.html
printf "import { runSpw } from './packages/spw-runtime/src/index'\n;(globalThis as any).Spw = { runSpw }\n" \
  | npx esbuild --bundle --format=iife --platform=browser --minify --target=es2022 --loader=ts --outfile=dist/longest-night/spw.js
```

Open `dist/longest-night/index.html` in a browser. `dist` is ignored by git, so the bundle stays out of the repository.

## Commits

Named in `wip.spw`.
