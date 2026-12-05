# Plan: respawn-2027

## Goal
- expressiveness / correctness / naming
- Spw respawns through the new year as a dated edition. A version exists only where someone needs a promise:
  - stored text needs an **edition**;
  - a consumer needs a **dated cut**;
  - a program needs a **contract**;
  - research needs a **dated canon cut**;
  - a learner needs a **rung**, which is a measure, not a version.
- Each reading change ships with four things: the judged wonder that earned it, its fixtures, a migration, and a warning in the cut before it.

## Scope
- In scope:
  - the reasons and the five clocks;
  - the edition gate: which reading changes go in, each homed in an existing plan;
  - an edition declaration and a reader that honours it;
  - a rung reader;
  - a migrator;
  - health measures: silent misreads, reader agreement, hosts on the current cut.
- Out of scope:
  - judging any trial: the owner judges them in interpretation-trials;
  - the site's workers (spw.rest, newyear.life, the hosts in glyph-physics `^["hosts"]`), beyond naming what they could claim;
  - the npm packages' semver.

## Files
- `docs/theory/spw/glyph-physics.spw`: the laws the gate draws on (about 255 lines).
- `.agents/plans/interpretation-trials/interpretation-trials.spw`: two new trials, `wonder_trial_doubling` and `wonder_trial_quote_kinds`. The file is over 1,000 lines, so splitting it by family is worth weighing separately.
- `packages/spw-seed/src/lexer/*`: gate items land in their home plans; this plan adds only the edition switch and the warnings.
- Flag: a reader that branches on edition keeps each edition's rules in one table, not as conditionals spread through the matchers.

## Commits
1. `reasons_and_clocks`: `.[theory,plans]`, the theory and this plan.
2. `edition_warnings`: `^seed[lexer]`, warnings in the 2026.12.13 cut, no reading change.
3. `edition_declaration_reader`: `^seed[reader]`.
4. `rung_reader`: `^seed[reader]`.
5. `edition_migrator`: `^seed[cli]`, run through `spw mutate`.
6. `reader_agreement_health`: `![health]`.
7. `web_spw_address`: `^seed[lexer]`.

## Agentic Hygiene
- Rebase target: `main`
- Rebase cadence: before commit 1, before merge
- Hygiene split: the uncommitted sound work (15 modified, 8 untracked files) lands first, on its own.

## Dependencies
- interpretation-trials: judgments and answers for each gate item.
- syntax-hardware-alignment: `url_comment_guard`, `lossless_glyph_token`, `comparison_in_checks`, p13, p18.
- plan-stream-parse-health: `entry_figure_nodes`.
- parser-releases: the cuts on the 13th carry the warnings and the preview.
- onboarding-quest: spw.quest teaches from the rung reader.

## Failure Modes
- Hard: an old file silently changes its reading under a new edition. An edition is declared or defaulted per root, never inferred from content.
- Soft: the edition grows to hold everything. The gate rule keeps it to judged trials.
- Non-negotiable:
  - two operators are never read as one;
  - no reading change without a warning cut before it.

## Validation
- Hypotheses:
  - each gate item removes at least one form from the probe set of silent misreads;
  - reader disagreements on spw.quest's bench fall from 8 toward 0.
- Negative controls: a file that declares no edition reads exactly as at 2026.12.13, so reading-drift is empty for it.
- Demo sequence: one lore.land chapter and one plan file read under both editions side by side, with the changed lines listed and sounded.

## Spw Artifact
- `wip.spw` beside this file. Theory at `docs/theory/spw/glyph-physics.spw`.
