# Plan: tooling-scripts-consolidation

Every script and npm name states what it runs. Spw-native analyzers live inside `spw` verbs. Dead and UI-era scripts retire behind warnings. Nothing a hook, skill, or mounted consumer runs breaks along the way. (Card and next move: [wip.spw](./wip.spw) · the review, per script: [tooling-scripts-consolidation.spw](./tooling-scripts-consolidation.spw) · index: [../index.spw](../index.spw))

## Goal

A read-only review on 2026-10-13 covered every script, npm name, hook source, and skill loader. Its sorting:
- **Keep:** the commit gate and the caches gate.
- **Consolidate:** three groups (archive checks, agent context, bundles).
- **Reintegrate:** seven analyzers into existing verbs or packages (`spw resolve`, `delta --ast`, `form`, `lint --particles`, one `spw review`, `spw plan` and `spw agent`, and the LSP smoke into `packages/spw-lsp`).
- **Deprecate:** UI-era and stale loaders.
- **Remove:** nine `scripts/lsp` re-export shims that nothing imports.

It also found work that needs doing:
- A hazard: `spw:reset` runs `git clean` on `.spw` with `--force` built in, and the local allowlist runs `spw:*` without a prompt.
- Hidden failures: `test:analyzers` fails 3 of 34 tests and `lsp:smoke` fails 2 of 22. Neither is in `test:run`.
- A broken source bundle: it omits `packages/`.
- Gate checks that test nothing.
- About a dozen npm names that misdescribe what they run.

Taste note: truthful names and one home per behavior, with shims before removals.

## Scope

- **In scope:** the named commits in [wip.spw](./wip.spw). One commit is one check, one verb absorption, or one script boundary.
- **Routed elsewhere:** `runtime-maintenance` owns fixing or retiring the seven `test:analyzers` failures before `~[pin_analyzers]` adds the suite to checks; `local-numbering-vcs` owns the VCS adapter across scripts.
- **Out of scope:**
  - Changing the commit gate's behavior.
  - Editing local agent settings. The allowlist is the owner's; this plan only removes the hazard from the script.

## Files

Hot regions live in the card's `touches` in [wip.spw](./wip.spw).

### Craft guard

`spw-lib.sh` (980 lines) and `agent-lib.sh` (1,105) are past the 600-line guard. `~[spw_plan_verbs]` shrinks the second.

## Commits

The sequence is `wip.spw` `^["commits"]`.

## Agentic Hygiene

- Rebase target: `main`. The recorded base is in `wip.spw` `^["cache"]`.
- Every move updates plan `touches`, because `plan-index --check` fails on missing paths.

## Dependencies

- **Needs:** `runtime-maintenance` (`~[analyzer_spacing]`, `~[analyzer_comment]`, `~[analyzer_open_brace]`, `~[analyzer_trial_bench]` before `~[pin_analyzers]`)
- **Shares:**
  - `audit-fuzz-truthfulness` and `hygiene-index-consolidation` (their alias steps moved here)
  - `plan-tooling-design` (the `spw plan` verbs)
  - `cli-mode-overhaul` (effect ceilings for the absorbing verbs)
  - `local-numbering-vcs` (git calls in scripts)
  - `caches-living-tree` (the cut gate is invoked by path)
  - `citation-navigation` (`spw resolve` absorbs the path check)
  - `commit-gate-redesign` (the hook sources, `run-review.sh`, and `poll-review.sh`)
  - `refactor-import-sprawl` (the dead `lib/spw` check in `run-review.sh` that its `?[gate_home]` may replace)
  - `plan-plugin-integration` (`plan-index.ts` and `agent-lib.sh`, which `spw_plan_verbs` moves)

## Failure Modes

- **Hard:**
  - A hook or a consumer hook sources a moved script.
  - A rename leaves the allowlisted prefixes.
- **Non-negotiable:**
  - `poll-review.sh` and `spw-syntax-review.ts` stay working, as shims if they move.
  - No destructive script carries a built-in force flag.
