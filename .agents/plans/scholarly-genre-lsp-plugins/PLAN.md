# Plan: scholarly-genre-lsp-plugins

Upgrade Spw's highlighters, LSP, and editor plugins (`vscode-spw`, `intellij-spw`, `neovim-spw`) around parseable intermediate forms, scholarly epistemic intelligence, constructive genre ecology, and interactive multi-plane cache reflection — treating attention as a byproduct of care rather than an optimization target.

---

## Goal

Give creative scientists and scholarly authors first-class product value across `spw-seed`, `spw-cli`, `spw-lsp`, and all three editor hosts: model the historical arc of publication (`journal_entry` lab notebook, `inquiry_probe` letter/preprint, `living_synthesis` monograph/tree, `intermediate_card` offprint/specimen, `curriculum_lab`, `exhibit_scene`, `canon_registry`) as a constructive genre ecology (`spw.genre.ecology/1`) that audits claim epistemic rungs (`#!settled | #!measured | #!proposed | #!interpretive | #!speculative`), source/quantity grounding (*"no source, no number"*), falsifiable wonder scaffolding (`~#hypothesis`, `~#expect`, `~#unblocks`), and care receipts (`#skim` → `#adversarial`); make `spw-lsp` honest, fast, and dual-read-complete across intermediate forms and interactive cache planes; upgrade TextMate, IntelliJ, Neovim, and LSP semantic-token highlighters for living-language syntax and intermediate cards; and open every editor instrument as a read-only parseable `.spw` card alongside interactive cache controls.

**Taste note**: *Epistemic honesty, anti-echo clarity, and attention-as-byproduct* — glyphs and truth come first (lexer errors, prose-fallback warnings, and ungrounded settled claims never stay silent), one hover answers what the page alone cannot (epistemic status, source/quantity lineage, wonder hypothesis/expectation, representational-disclosure plane), and cache reflection records session dwell as a byproduct of inquiry without ever entering durable product identity (`irRefKey`).

---

## Scope

- **In scope**:
  - **Constructive Genre Ecology & Publication Inspector (`spw-seed` + `spw-cli`)**: `packages/spw-seed/src/canonical/genre-ecology.ts` (+ `spw inspect genre` / `publication` in `spw-cli`) classifying constructive publication genres from structural promises, auditing claim epistemic rungs, source/quantity grounding (`#>src_`, `source:`, `reads: %[...]`), falsifiable wonder fields (`hypothesis`, `expect`, `unblocks`, `!probe`), provenance care rungs, kinematic alignment, and `~#attention_role: #byproduct_of_care`, serialized via 0-error `formatGenreEcologySpw`.
  - **LSP Honesty, Performance, Scholarly Hovers, Dual-Read Cards, & Interactive Cache Control (`spw-lsp`)**:
    - Non-trace `eventPolicy` (`'diagnostics'` / `'none'`) across `server-index.ts`, `outline.ts` (warm reuse), `anchor-lines.ts`, and `spw-selector.ts`; clean `workspace/symbol` frame labels.
    - Honesty diagnostics in `analysis.ts`: publish lexer errors even when `parseResult.success` is true, surface prose-degradation warnings, and emit gentle `spw-epistemic` hints for settled/measured claims carrying ungrounded numbers.
    - Workspace root parity in `helpers.ts` (`.spw/workspace.spw` `^["roots"]` merged with consumer-first precedence) + `@root#anchor` (`p8`) citation selection/navigation + `#fragment` path-peek fix in `display.ts` + full scientific wonder parsing (`hypothesis`, `tension`, `expect`, `unblocks`) in `wonder.ts` + scholarly/intermediate-card hover in `scholarly-hover.ts`.
    - Live `dualReadSpw` cards across `spw/cacheReflection`, `spw/geometry`, `spw/geometricResonance`, `spw/surfaceProfile`, `spw/kinematics`, and `spw/genreEcology`, plus real `runtime_cache` / `corpus_memo` sampling and interactive `spw/cacheAction` + `workspace/executeCommand` (`spw.cache.*`) handlers in `cache-actions.ts` and `science-probes.ts`.
  - **Highlighters (`vscode-spw`, `intellij-spw`, `neovim-spw`, `spw-lsp`)**:
    - Fix inline `# comment` token bleed in `semantic-tokens.ts` and cold-file fallback (`getDocumentText`), plus highlight signed/unit numbers (`-24dB`, `280ms`), `_` intrinsic coupling (`?_temp`), `@bc:<hex>` pointers, `spw.*/N` schema IDs, `~#facet:` cards vs `~#name(...)` appositions, `#[episode]`, `@root#anchor` citations, EOL postfix `?`/`!`, and epistemic claim focuses (`#!settled`, `#!measured`, `#!speculative`) across `spw.tmLanguage.json`, synced IntelliJ TextMate bundle, and `syntax/spw.vim`.
  - **Editor Plugins (`vscode-spw`, `neovim-spw`, `intellij-spw`)**:
    - Read-only `spw-card:` virtual document provider in VS Code (`card-view.ts`) eliminating dirty untitled report tabs and auto-selecting `spw` language mode when Card Law holds; interactive `spw.manageCache`, `spw.inspectKinematics`, and `spw.inspectGenre` commands.
    - Neovim `:SpwCache [warm|evict|pin|clear]` interactive actions + buffer keymaps, `:SpwKinematics`, `:SpwGenre`, and `filetype=spw` card splits.
    - IntelliJ synced TextMate grammar, `Inspect Scene Kinematics` and `Inspect Genre & Publication` actions (`SpwCliInvocation.kt`, `SpwInstrumentActions.kt`, `plugin.xml`), and clickable navigation on `SpwAnnotationLineMarkerProvider.kt` gutter icons.
- **Out of scope**:
  - Adding a full native PSI AST parser in Kotlin for IntelliJ (TextMate + CLI/LSP instruments keep `sinceBuild = 242` compatibility intact).
  - External network calls to academic APIs (Crossref, ORCID, arXiv) inside the portable kernel or LSP.
  - Modifying historical archived `.spw/caches/journal/2026-09-30-gemini-shelf` files (append-only permanence law).

---

## Files

Hot regions live in the card's `touches` in [wip.spw](./wip.spw).

### Craft guard

- `packages/spw-lsp/src/handlers/display.ts` (1,326 lines), `packages/spw-lsp/src/server-index.ts` (1,390 lines), and `packages/spw-lsp/src/handlers/spw-probes.ts` (689 lines) are already above 600 lines; keep edits inside them surgical (<25 lines) and house all new logic in focused sibling modules (`scholarly-hover.ts`, `cache-actions.ts`, `science-probes.ts`, `genre-ecology.ts`, `inspect-genre.ts`, `card-view.ts`), each under 400 lines and ≤10 imports.
- `packages/spw-seed/` retains zero runtime, node-fs, or editor dependencies.

---

## Commits

The sequence is `wip.spw` `^["commits"]`.

### Fuzz strategy

- **Explore**: targeted vitest runs (`genre-ecology.test.ts`, `inspect-genre.test.ts`, `scholarly-lsp.test.ts`, `check-grammar.mjs`).
- **Stabilize**: `npm run typecheck:refs && npm run build && npm run test:lsp && npm run test:cli && npm run test:runtime`.
- **Ship**: `poll-review.sh --scope=staged`, `lint:spw`, `lint:docs`, `spw:plan:index --check`, `sync-grammar.mjs --check`.

---

## Agentic Hygiene

- **Rebase target**: `main`. The recorded base is in `wip.spw` `^["cache"]`.
- **Rebase cadence**: before commit 1, before merge
- **Hygiene split**: none

---

## Dependencies

- Builds on `living-language-kinematics` (`07493e66`) and coordinates with `editor-inspection-instruments`, `editor-reading-hierarchy`, `caches-living-tree`, `citation-navigation`, and `vscode-authoring-probe-loop`.

---

## Failure Modes

- **Hard**: Editing `extensions/intellij-spw/.../spw.tmLanguage.json` directly instead of regenerating via `sync-grammar.mjs` — prevented by running `node extensions/intellij-spw/scripts/sync-grammar.mjs` and `check-grammar.mjs`.
- **Soft**: Disk session directories (`.spw/gen/session/cli-cache`, `.spw/gen/session/corpus-memo`, `.spw/caches`) absent in minimal consumer repos — handled cleanly via `omitCacheLayer` with explicit `omission` and `next` fields rather than throwing.
- **Non-negotiable**: Every `dualReadSpw` card returned by `spw-lsp` and `spw inspect genre --spw` MUST parse with 0 errors and 0 warnings; attention/cache concentration MUST NEVER enter `irRefKey` or rename product identity.

---

## Validation

- **Hypotheses**:
  - `inspectGenreEcology` accurately distinguishes `journal_entry` (append-only dated record), `inquiry_probe` (wonder-driven falsifiable probe), `living_synthesis` (sourced claims + receipts), and `intermediate_card` (dual-read disclosure), flagging ungrounded quantitative claims in settled frames.
  - `spw-lsp` surfaces lexer errors and prose-fallback warnings as diagnostics, resolves `.spw/workspace.spw` `@tree`/`@journal` roots and `@root#anchor` refs, strips `#fragment` on path peek, and executes `spw/cacheAction` (`warm_workspace`, `evict_uri`, `pin_hot`, `clear_trials`, `clear_graph`) with 0-error `dualReadSpw` cards.
  - `check-grammar.mjs` and `sync-grammar.mjs --check` pass with new scopes for signed/unit numbers, `@bc:` pointers, `spw.*/N` schemas, `_` intrinsic coupling, `#[episode]`, `@root#anchor`, and epistemic claim statuses.
- **Negative controls**:
  - Inline `# comments` and prose strings do not leak operator/number semantic tokens or false reference diagnostics.
  - `AttentionNote` concentration and cache tiers remain strictly observational (`~#attention_role: #byproduct_of_care`).
- **Demo sequence**:
  - `npm run spw -- inspect genre .spw/caches/tree/spw/inspection-and-ir.spw --spw`

---

## Spw Artifact

`.agents/plans/scholarly-genre-lsp-plugins/scholarly-genre-lsp-plugins.spw`
