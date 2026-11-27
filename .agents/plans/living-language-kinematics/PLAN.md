# Plan: living-language-kinematics

Strengthen Spw's lexer, parser, and intermediate representations as one living-language spine, and ship in-place scene-seed kinematics (`inertia` & `velocity`) plus marketable channel projections (`x_post`, `midjourney`, `model_brief`).

---

## Goal

Advance `spw-seed` and `spw-cli` toward linguistic strength and composable tooling combinatorics over legacy quirks: promote gap edges (`leftGap`/`rightGap`), signed/unit number literals (`-30`, `280ms`, `-24dB`), and `streamDepth`-guarded `>>` into the lexer and lite scanner; complete 4-slot commutative brace reading (`word<concept>(scene)[mode]{body}` with preserved `slotOrder`), same-line medial capsule guards, phrase-wall postfix binding (`door[closed]~`), and generalized `_` intrinsic operator coupling in the parser; enforce the **Card Law** (every `--spw` intermediate form across `spw-card`, `graph`, `form`/`geometry`, and `granularity` parses back with zero errors); and introduce an in-place **Scene Seed Kinematics** interpreter (`measureSceneKinematics` / `spw inspect kinematics`) that measures the linguistic inertia and velocity of a semantic space alongside channel readiness for X/Twitter spells, Midjourney depiction briefs, and cross-model handoffs.

**Taste note**: *Expressiveness, parity, and operational truth* — every mark, gap, and brace wall carries a single geometric law across lexer, lite scanner, parser, preview, and parseable intermediate Spw cards, turning intermediate representations into playable, marketable artifacts rather than opaque compiler exhaust.

---

## Scope

- **In scope**:
  - **Lexer & Lite Scanner**: `TokenGapEdge` (`leftGap`/`rightGap`) stamped on tokens; `state.trace` eventless fast path when `eventPolicy !== 'trace'`; `streamDepth` guard on `>>` in `containers.ts` and `lite/scan.ts`; signed and unit-suffixed `NUMBER` tokens (`-30`, `1e-3`, `280ms`, `-24dB`, `440Hz`) synchronized between `matchNumber` and `lite/scan.ts`.
  - **Parser & AST**: same-line boundary guard on medial capsules (`medial_stays_on_line`); 4-slot commutative noun/operation brace reading (`<concept>` before another slot joins the slot run, preserving `slotOrder` in AST and `previewAST`); postfix operator discharge after slotted phrases (`door[closed]~`); generalized `_` intrinsic coupling (`op.coupling: 'intrinsic' | 'referential'`) across all operators.
  - **Marketable Intermediate Forms (The Card Law)**: strict atom/key quoting in `spw-card.ts`; parseable Spw card emitters for `geometry-inspect.ts`, `geometric-resonance.ts`, `ir/granularity.ts`, and `spw form --spw`; channel readiness projections (`x_post` `#`/`$`/`@` lexer hygiene + 280-char frame, `midjourney` enclosure/material/axis extraction, `model_brief` handoff).
  - **Expressive Scene Seeds & Semantic Kinematics**: `packages/spw-seed/src/canonical/scene-kinematics.ts` interpreting single-beat and multi-beat `.spw` scene seeds in place to compute `inertia`, `velocity`, `momentum`, `regime` (`poised | ballistic | orbital | crystallized`), channel readiness, and pivot suggestions, wired into `spw inspect kinematics` (alias `scene`).
- **Out of scope**:
  - Replacing the generator combinator engine wholesale with a bytecode VM (staged separately under `parse-columns`).
  - WebGL/WGSL visual canvas shaders or external API network calls to X or Midjourney.
  - Full general-purpose Turing-complete runtime recursion (`wonder_trial_evaluation_core`).

---

## Files

```
[NEW] .agents/plans/living-language-kinematics/PLAN.md
[NEW] .agents/plans/living-language-kinematics/wip.spw
[NEW] .agents/plans/living-language-kinematics/living-language-kinematics.spw
[MOD] .agents/plans/index.spw
[MOD] packages/spw-seed/src/types/gaps.ts
[MOD] packages/spw-seed/src/types/token.ts
[MOD] packages/spw-seed/src/types/index.ts
[MOD] packages/spw-seed/src/types/ast/nodes.ts
[MOD] packages/spw-seed/src/lexer/state.ts
[MOD] packages/spw-seed/src/lexer/tokenize.ts
[MOD] packages/spw-seed/src/lexer/gaps.ts
[MOD] packages/spw-seed/src/lexer/matchers/containers.ts
[MOD] packages/spw-seed/src/lexer/matchers/literals.ts
[MOD] packages/spw-seed/src/lexer/matchers/identifiers.ts
[MOD] packages/spw-seed/src/lexer/matchers/operators.ts
[MOD] packages/spw-seed/src/lexer/matchers/whitespace.ts
[MOD] packages/spw-seed/src/lexer/matchers/punctuation.ts
[MOD] packages/spw-seed/src/lite/scan.ts
[MOD] packages/spw-seed/src/grammar/expressions.ts
[MOD] packages/spw-seed/src/instrumentation/preview.ts
[MOD] packages/spw-seed/src/normalize.ts
[MOD] packages/spw-seed/src/canonical/self-mass.ts
[MOD] packages/spw-seed/src/canonical/spw-card.ts
[MOD] packages/spw-seed/src/canonical/geometry-inspect.ts
[MOD] packages/spw-seed/src/canonical/geometric-resonance.ts
[MOD] packages/spw-seed/src/canonical/index.ts
[MOD] packages/spw-seed/src/ir/granularity.ts
[NEW] packages/spw-seed/src/canonical/scene-kinematics.ts
[NEW] packages/spw-seed/src/canonical/scene-kinematics.test.ts
[NEW] packages/spw-seed/src/grammar/living-language.test.ts
[MOD] packages/spw-seed/src/lexer/lexer.test.ts
[MOD] packages/spw-seed/src/experimental/columns/readings.test.ts
[MOD] packages/spw-seed/src/grammar/reading-stops.test.ts
[MOD] packages/spw-seed/src/index.ts
[MOD] packages/spw-runtime/src/session/hot-session-format.ts
[MOD] packages/spw-runtime/src/session/hot-session.test.ts
[MOD] packages/spw-cli/src/geometry.ts
[MOD] packages/spw-cli/src/workspace.ts
[MOD] packages/spw-cli/src/inspect-args.ts
[MOD] packages/spw-cli/src/inspect.ts
[NEW] packages/spw-cli/src/inspect-kinematics.ts
[NEW] packages/spw-cli/src/inspect-kinematics.test.ts
[MOD] packages/spw-cli/templates/init/presets/quest/.spw/quest/shelves.spw
[MOD] packages/spw-cli/templates/init/presets/quest/.spw/quest/experiments.spw
[MOD] packages/spw-cli/templates/init/presets/quest/.spw/quest/asks.spw
```

### Craft guard

- `packages/spw-seed/src/grammar/expressions.ts` is already >600 lines (existing debt tracked in `runtime-maintenance`); keep edits localized and extract pure helpers where clean without exceeding 12 imports.
- All new modules (`scene-kinematics.ts`, `inspect-kinematics.ts`, tests) stay well under 400 lines and ≤8 imports, with zero external or runtime dependencies in `packages/spw-seed/`.

---

## Commits

1. `.[plans] — file living-language-kinematics plan and scene-seed specification`
2. `^seed[lexer,lite] — add token gap edges, eventless fast path, streamDepth >> guard, and signed/unit numbers`
3. `^seed[parser,ast] — unify 4-slot brace order, same-line medial capsules, phrase postfix marks, and intrinsic _ coupling`
4. `^seed[ir,cli] — enforce Spw Card Law across emitters and ship in-place scene-seed kinematics + channel projections`

### Fuzz strategy

- **Explore**: targeted vitest runs (`living-language.test.ts`, `scene-kinematics.test.ts`, `lite/scan.test.ts`, `inspect-kinematics.test.ts`).
- **Stabilize**: `npm run fuzz:stabilize` (`tsc --noEmit` + `test:runtime`) + full `vitest.seed.config.ts`.
- **Ship**: `poll-review.sh --scope=changed`, `lint:spw`, `lint:docs`, `spw:plan:index --check`.

---

## Agentic Hygiene

- **Rebase target**: `main@b00f3b05`
- **Rebase cadence**: before commit 1, before merge
- **Hygiene split**: none (clean working tree on `main@b00f3b05`)

---

## Dependencies

- Coordinates with `brace-slot-reading`, `syntax-hardware-alignment`, `cli-sense-reorientation`, `editor-inspection-instruments`, `precipitate-model-alignment`, and `relationship-contours` (declared under `shares` / `feeds` in `wip.spw`).

---

## Failure Modes

- **Hard**: `lite/scan.ts` and `lexer/tokenize.ts` diverging on signed/unit numbers or `>>`, breaking `lite/scan.test.ts` or `line/read.ts` — prevented by mirroring exact boundary rules and running `scan.test.ts`.
- **Soft**: unit-suffixed `NUMBER` tokens (`280ms`) producing `NaN` in `self-mass.ts` — prevented by guarding numeric coercion in `self-mass.ts`.
- **Non-negotiable**: Every `--spw` card emitted by `formatSpwCard`, `spw graph --spw`, `spw form --spw`, and `spw inspect kinematics --spw` MUST parse through `parse()` with 0 errors and 0 warnings.

---

## Validation

- **Hypotheses**:
  - `%level[-30]`, `^ear{ =voice[modal] %level[-30] }`, `quick[280ms]`, `<a<b>>`, `beans<food>(kitchen)[mode]{stew}`, `door[closed]~`, and `?_temperature` all lex and parse with 0 errors and preserve author order in `previewAST`.
  - `spw graph --spw`, `spw form --spw`, `spw form --resonance --spw`, and `spw inspect kinematics --spw` all round-trip through `parse()` with 0 errors.
  - Scene-seed kinematics cleanly separates high-velocity/low-inertia (`ballistic` riff) from high-inertia/high-velocity (`orbital` studio world) and high-inertia/low-velocity (`crystallized` spec).
- **Negative controls**:
  - Hyphenated identifiers (`spw-v0`, `my-var`), ISO dates (`2026-11-27`), medial relations (`bagel<scent>coffee`, `a<r>b<s>c`), and `[reg=facet]` stamps remain intact across all 1,382+ `.spw` files.
- **Demo sequence**:
  - `npm run spw -- inspect kinematics .agents/plans/living-language-kinematics/living-language-kinematics.spw --spw`

---

## Spw Artifact

`.agents/plans/living-language-kinematics/living-language-kinematics.spw`
