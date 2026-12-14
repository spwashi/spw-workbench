# Plan: operator-combinations

Unify prefix/postfix operator chains, 24-order brace slots, perspective composition, and staged runtime quotation/deferral across the December 13 release candidate.

## Goal

Give Spw operators one predictable algebra of combination across grammar, normalization, form inspection, and runtime evaluation. Prefix chains (`~!x`, `~*x`, `*~x`, `%$x`, `$#[x]`, `@~x`, `@.x`) become the exact right-to-left dual of postfix chains (`x~!`, `[x]~$`), every phrase head accepts brace slots in author order without leaking duplicates, and staged operators (`$[form]{…}`, `~`, `!`, `*`, `?`) compose non-commutatively instead of eagerly collapsing their operands.

**Taste note**: Expressiveness and linguistic consistency — align `inspectForm`, `normalizeToONF`, and `interpretSeed` on Spw's canonical reader vocabulary (`word`, `mark`, `fixity`, `mode`/`body`/`scene`/`concept`, `observer`) so `.[body.word]{$[form]{…}}` is genuine `.` property access over `$` quotation rather than an external special case.

## Scope

- **In scope**:
  - Carry forward the December 13 release-day fixes (bare HTTP(S) URLs, explicit dot-path parity, bundled `containers.ts` lazy reference fix, occurrence mapping, reversible question fold in seed/LSP/VS Code).
  - Unify prefix operator chaining (`XYname`, `XY[x]`) across all 12 single-character operators (`! ^ ~ ? * = @ # . & $ %`), fixing mark absorption on `@~` and `@.` and low-context false positives on `~.name`.
  - Extend symmetric brace-slot order (`[frame]`/`{body}` in either order on prefix acts; all 4 slots in all 24 orders on perspectives, nouns, and postfix acts) while preventing duplicate same-line slots from leaking onto outer `ExpressionNode`s.
  - Preserve `label`, `couplingMode`, `valence`, and accurate `actPlacement` (`prefix` | `postfix`) through ONF lowering and value projection.
  - Implement staged runtime semantics in `spw-runtime`: first-class `$[form]{…}` quotation (0 writes in both `inspectForm` and `interpretSeed`), true `~` potential suspension actualized by `!` and committed by `*` (`!~` vs `~!`, `*~` vs `~*`), and lazy conditional evaluation on `?`.
  - Unify `inspectForm` and `spw inspect form` around canonical linguistic roles (`word`/`name`, `mark`/`operator`, `fixity`, `mode`/`frame`, `body`, `scene`/`scope`, `concept`/`capsule`, `observer`, `label`, `subject`).
  - Regenerate `docs/theory/spw/act-chains-today.spw` to record the measured matrix delta.
- **Out of scope**:
  - Final public tag/cut and Touch ID commit execution (gated by human review).
  - Unslotted infix bond merging (`a@b`, `=foo@(<bar>)`) pending `wonder_trial_joins` / `wonder_trial_observer_postfix`.

## Files

- `[NEW]` `.agents/plans/operator-combinations/PLAN.md`
- `[NEW]` `.agents/plans/operator-combinations/wip.spw`
- `[NEW]` `.agents/plans/operator-combinations/operator-combinations.spw`
- `[MOD]` `.agents/plans/index.spw`
- `[MOD]` `packages/spw-seed/src/lexer/matchers/literals.ts`, `index.ts`, `../tokenize.ts`
- `[NEW]` `packages/spw-seed/src/lexer/http-url.test.ts`
- `[MOD]` `packages/spw-seed/src/grammar/containers.ts`
- `[MOD]` `packages/spw-seed/src/grammar/references.ts`
- `[NEW]` `packages/spw-seed/src/grammar/perspective.ts`
- `[MOD]` `packages/spw-seed/src/grammar/expressions.ts`
- `[MOD]` `packages/spw-seed/src/grammar/postfix-mark.test.ts`
- `[NEW]` `packages/spw-seed/src/grammar/operator-combinations.test.ts`
- `[MOD]` `packages/spw-seed/src/types/ast/nodes.ts`, `onf.ts`
- `[MOD]` `packages/spw-seed/src/instrumentation/preview.ts`
- `[MOD]` `packages/spw-seed/src/normalize.ts`, `normalize-construction.ts`, `source-normalization.ts`, `source-normalization.test.ts`
- `[NEW]` `packages/spw-seed/src/experimental/question-fold.ts`, `question-fold.test.ts`
- `[NEW]` `packages/spw-seed/src/experimental/form-inspection.ts`, `form-inspection.test.ts`
- `[MOD]` `packages/spw-seed/src/experimental/pivots.test.ts`
- `[MOD]` `packages/spw-seed/src/index.ts`, `reader.ts`
- `[MOD]` `packages/spw-runtime/src/state/register-bank.ts`
- `[MOD]` `packages/spw-runtime/src/interpreter/interpreter.ts`
- `[NEW]` `packages/spw-runtime/src/interpreter/property.test.ts`
- `[NEW]` `packages/spw-runtime/src/interpreter/operator-combinations.test.ts`
- `[MOD]` `packages/spw-runtime/src/session/hot-session.test.ts`
- `[MOD]` `packages/spw-lsp/src/reader.ts`, `stdio-server.ts`, `handlers/spw-probes.ts`, `__tests__/form-context.test.ts`
- `[MOD]` `packages/spw-cli/src/inspect.ts`, `inspect-args.ts`, `inspect-source.ts`
- `[NEW]` `packages/spw-cli/src/inspect-form.ts`, `inspect-form.test.ts`
- `[MOD]` `extensions/vscode-spw/package.json`, `README.md`, `src/commands.ts`, `src/contributes.test.ts`
- `[NEW]` `extensions/vscode-spw/src/question-fold.ts`, `scripts/question-fold.test.cjs`
- `[MOD]` `scripts/release/build-parser-release.test.ts`, `scripts/release/smoke-vscode-extension.mjs`
- `[MOD]` `docs/theory/spw/act-chains-today.spw`, `docs/runtime/md/parser-release.md`, `CHANGELOG.md`
- `[NEW]` `docs/learn/perspective-and-form.md`

### Craft guard

- `expressions.ts`, `normalize.ts`, and `register-bank.ts` already sit near or above 600 lines; perspective parsing and form quotation helpers are extracted into focused modules (`grammar/perspective.ts`, `experimental/form-inspection.ts`) so existing files stay cohesive and single-responsibility.
- `packages/spw-seed` remains 100% portable with zero runtime/DOM imports.

## Commits

1. `.[plans]` — establish operator-combinations plan and semantic laws
2. `&[seed]` — preserve bare HTTP(S) URLs and defer recursive frame parsers
3. `&[seed,runtime]` — unify explicit dot-property paths and occurrence mapping
4. `&[seed,lsp,vscode]` — preview and apply reversible question folds with native undo
5. `&[seed]` — unify prefix/postfix operator chains, 24-order slots, and tight perspectives
6. `&[seed,runtime,cli]` — compose `$[form]` quotation, `~`/`!`/`*`/`?` staging, and canonical role inspection
7. `.[theory,docs]` — record measured act-chain table, perspective guide, and release notes

## Agentic Hygiene

- **Rebase target**: `main@320515e052fc192de199bf52e36b6445270470ed`
- **Rebase cadence**: branched directly from `main@320515e0`; verify before commit 1 and before merge
- **Hygiene split**: none (clean worktree `.claude/worktrees/operator-combinations`)

## Dependencies

- Coordinates with `brace-slot-reading` and `december-release-review` (supersedes the unmerged preview layer with unified operator combination semantics).

## Failure Modes

- **Hard**: Prefix chaining breaking path-ref sugar (`~./foo`), particles (`#:`, `#!`, `#>`, `~#`), bullets (`..`), or comments (`//`). Mitigated by preserving lexer precedence and gating `~` path errors strictly on `./`, `../`, `/`.
- **Soft**: Multi-expression bodies under role descent (`.[body.word]{$[form]{a; b}}`) returning a silent first element. Mitigated by reporting explicit `ambiguous` status in `inspectForm` and omitting scalar `.word` on multi-item body records in runtime quotation.
- **Non-negotiable**: `$[form]{expr}` and `inspectForm` must never dispatch register writes or side effects from `expr`; every written operator mark in a chain must appear in the AST (`0` absorbed marks in `act-chains-today.spw`).

## Validation

- **Hypotheses**:
  - Prefix chains (`XYname`, `XY[x]`) eliminate all `A` (absorbed) cells and upgrade non-fused `S` cells to `J` (chained subject composition) in `act-chains-today.spw`.
  - `!~{=rain{1}}` and `*~{=rain{1}}` perform register writes (`>= 1`), whereas `~!{=rain{1}}`, `~*{=rain{1}}`, and `$[form]{=rain{1}}` perform `0` register writes.
  - `.[body.word]{$[form]{…}}` (and `.[body.name]{…}`) returns `'remember'` for both `maya@cut[rough]{?remember{rain}}` and `maya@{remember{rain}?}[rough]` in **both** `inspectForm` and `interpretSeed`.
- **Negative controls**:
  - `npm run lint:spw` across the full `.spw` corpus passes with 0 errors.
  - Bare `maya@cut`, `maya @cut[rough]`, `key = value`, `bagel<scent>coffee`, `~<consequence>`, and `$box[measure]{presence}<measurement>` keep their established parses.
- **Fuzz / test strategy**:
  - Explore: `npm run test:seed` + `npx tsx scripts/analyzers/act-chain-table.ts`
  - Stabilize: `npm run fuzz:stabilize` + `npm run test:cli` + `npm run test:lsp`
  - Ship gate: `npm run fuzz:ship` + `npm run lint`

## Spw Artifact

`.agents/plans/operator-combinations/operator-combinations.spw`

## Release verification follow-up

Check quoted operator chains for repeated expansion and compare static role paths with runtime dot access. Keep raw ONF argument paths separate from linguistic views. Exercise nested scene, subject and body descent, ambiguity, and a long chain with a quoted assignment. Validate the built browser variants and record the rule in the language guide and Spw note.

## Open operator chains and choice

Pre-change probes on 320515e0 with the local operator worktree found that a transform discarded its left input, even for an open force, and that a successful alternative still ran the fallback. In a strict ordered lattice scan for `?~!`, 787 .spw files were scanned. The first result (.spw/agent-surface.spw) matched 3/3 marks in order. The scan cannot establish adjacency, parse structure or effects. No runtime directory existed to snapshot. Use fresh banks for positive and reversed-order controls.

1. Use the authored AST to identify an unfilled prefix operand on the right of ->. Preserve written ONF and bind only in value projection. Keep quoted inputs unprojected, condition bodies lazy, and closed targets independent.
2. Make | evaluate only the first successful choice under the same test as ?. Compare effects of prefix, postfix and transform chains. Include skipped alternatives and closed expressions as controls.
3. Read a terminal -> $[form] -> .[role] structurally with exact source ranges, without interpreting the pipeline. Test the browser build and publish examples in the guide and semantic note.

The open-chain matrix exposed a hash between transform arrows being consumed as prose and a missing right term crashing normalization. Keep prose titles intact, preserve missing operands as holes with separate provenance, and test all 144 spaced pairs. Extend value projection to explicit _ inputs with nearest-transform scope and a single lazy value per transform. Quotation and omitted perspective context stay opaque. Exercise suspended and skipped writes, repeated inputs and nested binding.

## December release preparation

Recover the reader and workbench bundle checks, native selection test and archive smoke coverage from the earlier December worktree. Update the parser guide for first-class quotation. Verify the staged candidate through the review hook's polling script, parser release tests, native extension checks, and local browser and distribution builds. Keep the dated public release for a clean human-authorized revision.

The source release script predates the monorepo move and omitted packages and the shared TypeScript configuration. Include tracked workspace sources, omit generated dependencies and check the archive against the staged candidate. Rehearse the dated parser separately from the versioned source, docs, JavaScript and extension archives.

## Consumer adoption follow-up

Keep the reviewed index separate. Expose structural form reading, authored occurrences, and a verified whitespace formatter in the browser reader. Ensure formatting preserves all meaningful tokens and AST roles, including postfix marks and tight perspectives. Add a portable candidate comparison command for consumers. Rehearse a fresh isolated preview without changing release pins.
