# Plan: runtime-maintenance

The runtime and seed give each behavior one home: legacy shims retired, the largest modules split along their reasons to change, one hash function, and package roots that run in a browser. (Card and next move: [wip.spw](./wip.spw) · index: [../index.spw](../index.spw))

## Goal

A read-only survey on 2026-10-13 found the runtime structurally sound. Runtime and seed import no outer package and have no relative import cycles, and `test:runtime` (190) and `test:seed` (853) pass. The debt is concentrated:

- **Size.** `state/register-bank.ts` is 899 lines and mixes value algebra, a memory budget, coupling, marks and provenance. `session/hot-session.ts` has 17 imports and holds a pointer store beside evaluate and inspect.
- **Legacy.** 88 of the 89 non-test files under `src/seed` and `src/runtime` are one-line re-exports. Only legacy tests use them, and `tsconfig.typecheck.json` never checks those tests. Four files in the runtime suite actually test the CLI.
- **Hashes.** A sha256-to-16-hex helper is copied four times. The FNV hashes read UTF-16 units, not bytes. `range-transform` `contentHash` slices an 8-character hash to 16, which does nothing. The owner chose one hash over raw UTF-8 bytes (fragment-pointers `hash_unity`).
- **Portability.** The seed index reaches `node:crypto` and `Buffer`; the parser and reader entries do not. The runtime root re-exports two node-only modules.

Taste: one home per behavior. Splits follow reasons to change, never line counts alone.

## Scope

- **In scope:** the named commits in [wip.spw](./wip.spw). One commit is one check or one module with one reason to change.
- **Routed elsewhere:** precipitate-model-alignment owns the `stages.ts` split; refactor-import-sprawl owns the package DAG; audit-ui-data-models owns sigil-table convergence; runtime-axis-traceability owns axis coverage; tooling-scripts-consolidation adds `test:analyzers` to the checks workflow after the analyzer commits are green.
- **Out of scope:** behavior changes to evaluation, and the LSP's own caches.

Hot files are the card's `touches`. Landed moves, including the hash, the node-free seed root, the test homes, and the shim retirement, are the `.[name]` lines in `wip.spw`.

## Agentic Hygiene

- Rebase target: `main`. The recorded base is in `wip.spw` `^["cache"]`.
- Each commit keeps `test:runtime`, `test:seed`, and `tsc` green.
- Stop after one commit. A green run that collects fewer tests is a failure.

## Commits

The sequence is `wip.spw` `^["commits"]`.

## Dependencies

- `parser-releases` consumes the landed portable roots; release verification can proceed without the remaining structural splits.
- `typescript-perf-audit-infra` supplies a comparable baseline before structural changes.
- `fragment-pointers` shares pointer-store behavior; preserve its contracts during `split_hot_session`.

## Spw Artifact

`wip.spw` retains the survey, risk model, commit sequence and unresolved public-surface question; no additional abstraction artifact is needed for this maintenance pass.
