# Plan: editor-reading-hierarchy

Every Spw editor shows glyphs and errors first, one hover answer second, and counts and instruments on demand, all drawn from one parse-derived role stream. A reader can then scan a file's topography (frames, anchors, claims, commits) instead of its chrome. (Card and next move: [wip.spw](./wip.spw) · rules and fact owners: [editor-reading-hierarchy.spw](./editor-reading-hierarchy.spw) · index: [../index.spw](../index.spw))

## Goal

The owner's screenshots of plan files in VS Code and Neovim showed:
- stream lines with identical bytes rendered two ways
- method names and bare paths in prose colored as paths
- frame lenses reading "7 topic" and "1 lens"
- incoming refs shown twice and naming deleted copies
- a cryptic header lens
- a resolved-path inlay on every root
- a metrics inlay on every wonder
- commits that don't scan by state or order

A pass over the caches tree traced each of these to code, and the tree's `spw/` surfaces already argue for the fix:
- a care ladder for what comes first
- glyphs before hue
- one role stream
- anti-echo with one owner per fact
- errors first
- declared modes
- lenses that act

Taste note: clarity and containment. The plan removes or relocates more than it adds.

## Scope

- **In scope:**
  - Semantic tokens, TextMate highlighting, code lenses, inlay hints, hover layering, and diagnostics tiering in `spw-lsp` and the shared grammar.
  - Neovim's inlay default.
  - VS Code's claim-status and valence palette.
  - Commit-frame rendering (derived ordinal and state role).
  - A census before and after.
- **Out of scope:**
  - The executeCommand route for lenses (owned by `vscode-authoring-probe-loop` `~[code_lens_commands]`).
  - Which files the annotation index holds (owned by `apposition-cache-granules`).
  - The gesture and owner tables as a contract (owned by `vscode-editor-contract`).
  - Pulses, garden stats, and brace metrics (staying in `spw-garden-geometry`).
  - New chrome.

## Files

Hot regions live in the card's `touches` in [wip.spw](./wip.spw).

### Craft guard

`display.ts` is 1,332 lines at `55e79d2e`, over twice the 600-line guard. Every builder that changes moves to its own module in the same commit, and none of them may grow `display.ts`.

## Commits

The sequence is `wip.spw` `^["commits"]`.

## Agentic Hygiene

- Rebase target: `main`. The recorded base is in `wip.spw` `^["cache"]`.
- Hygiene split: none.

## Dependencies

- **Needs:** `local-numbering-vcs` (the derived-ordinal rule, for `~[commit_frame_roles]` only); `audit-ui-data-models` (the operator words, for `~[operator_modifiers]` only).
- **Supersedes:** `vscode-cognitive-surface`, whose hierarchy commits move here.
- **Shares:**
  - `vscode-editor-contract` (gesture and owner tables)
  - `spw-garden-geometry` (hover and inlay commits move here)
  - `vscode-plugin-performance` (`semantic-tokens.ts`)
  - `plan-plugin-integration` (a commit-ref token type)
  - `citation-navigation` (refs outside strings)
  - `apposition-cache-granules` (index scope)
  - `neovim-spw-surfaces`
  - `plan-stream-parse-health`

## Failure Modes

- **Hard:**
  - A host keeps painting prose because one layer still reads Spw on its own.
  - A removed surface was the only route to a fact.
- **Soft:** hosts drift apart.
- **Non-negotiable:**
  - Errors are never hidden by a profile.
  - No meaning rides on hue alone.
  - Capture mode restores every surface exactly.

## Validation

- **Hypotheses:**
  - Lenses and inlays per 100 lines fall by at least half, with no fact lost.
  - Stream prose and `#` comments carry zero painted tokens in every host.
  - Every lens has a unit and an action.
  - The role stream paints no operator inside a span the lexer reads as a phrase, string or comment, and potential (`~`) and perspective (`@`) paint apart in every host.
- **Cost:** the server reuses the parse tokens, so the role stream adds no lex. The reader bundle pays a full lex in the browser: 71 ms on the 78 KB `life-and-mind.spw` against 14 ms for the regex scanner (2026-10-26).
- **Demo:** open `citation-navigation/wip.spw`. Stream lines render alike, and commits scan by state and derived order.
