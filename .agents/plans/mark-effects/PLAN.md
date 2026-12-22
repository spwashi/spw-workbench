# Plan: mark-effects

What each of the twelve marks does to a thing, found by running lines and kept in one table. Opened on 2026-12-21, the longest night, with a page that lets a visitor hold a word and send it through marks. (Card, commits and open questions: `wip.spw`.)

## Goal

`act-chains.spw` proposes what each mark does. `act-chains-today.spw` records how the parser reads every pair. [Mark effects today](../../../docs/theory/spw/mark-effects-today.spw) records the runtime answer, register writes and omitted attachments for eight spellings per mark. Regenerate it when a reading changes and review the diff.

## Scope

- **In scope**: a generated table of what each mark answers and writes; a test that nine short rules still call every line; a way to print one line's answer from the CLI; the page.
- **Out of scope**: what a mark should mean (`interpretation-trials`), what it is called (`audit-ui-data-models`), and the open bracket that goes unsaid (`reactant-reading`).

## What is known

Counts and lines are in the journal entry `2026-12-21-longest-night`. In short:

- An arrow line and nested braces answer alike, in 67,860 lines of one to four marks.
- On a held thing the twelve marks are all different. On a plain word `!` looks like `.` and `*` looks like `=`, so a demonstration should start from something held.
- Nine rules predict the answer kind for all 22,620 arrow chains of one to four marks starting from `x`. Exact numbers need two more distinctions. A card carries its saved write count. A view has the magnitude of its contents, even when that magnitude is zero. Try `x -> % -> $ -> = -> %` and `x -> % -> @ -> = -> %`. Both give 0.
- Swapping two marks changes the answer in 17 of 66 pairs on a plain word and 23 on a held one.
- One turned mark reaches further the nearer it is to the end: on four marks, the last moves the answer 75% of the time and the first 47%.
- Of the 144 ways to send a held word through two marks, 20 give the word back, 3 answer nothing and 1 answers 1. The page asks for all three.

## Reproduce the observations

[Reader samples](../../../docs/theory/spw/reader-samples.spw) contains the shared inputs. The bench compares Seed's parser and line reader on lines, parts and leading marks. A partial line counts as a difference. The runtime can omit a scope even when both readers accept the line, as in `!(x)`. A host can run the same inputs and compare its own results with the JSON report.

```
npm run analyze:trials -- docs/theory/spw/reader-samples.spw --parted
npm run --silent analyze:mark-effects -- --json
npm run analyze:mark-effects -- --check
npm run analyze:mark-effects -- --write
npm run test:analyzers -- spw-trial-bench.test.ts mark-effects.test.ts
```

## The page

Run `npm run build:longest-night` and open `dist/longest-night/index.html`. Try “One bracket short” to see where the parser wants the missing close, what the line reader leaves unread and when the runtime releases the word.

## Commits

Named in `wip.spw`.
