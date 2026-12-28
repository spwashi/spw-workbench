# Plan: citation-navigation

Design a workbench atlas for constructs, evidence, and collaborative inquiry. The directory name is retained so earlier links remain valid.

## Goal

Make a novel Spw codebase imaginable through structural movement, authored relationships, evidence trails, and resumable inquiry. Preserve the useful existing editor features while auditing whether their architecture and information organization support those journeys. Taste: legibility, semantic correctness, and continuity between human and agent sessions.

## Scope

- **Design in scope**: construct navigation, question-led information architecture, LSP/plugin responsibility audit, reading trails, evidence provenance, and model-independent consultation parcels.
- **Current work**: plan-local design and evidence documents. Consultations are prepared for the human to take into other sessions; none have been dispatched.
- **Implementation selection**: audit first, then choose one end-to-end journey. Citation freshness remains a candidate within the larger design.
- **Out of scope**: automatic agent dispatch, grammar invention, source rewrite before evidence, consumer site changes, mount updates, plugin publishing.
- Entry: `workbench-atlas.spw`; choose a parcel in `consultation.spw` rather than reading the entire collection.
- **Named-root anchors (p8, 2026-10-13)**: the owner chose the ref form `@tree#src_x` in `syntax-hardware-alignment`, and it is routed here together with refs outside strings. This is not grammar invention, because the form already parses; the work is reading it.
  - The parser reader keeps it.
  - `spw resolve`, the cut gate, and the LSP find its file through the root declared in `.spw/workspace.spw` and that directory's anchor index.
  - The editors color it as one citation.
  - The regex fallback and graph scanners stop reading refs inside strings and comments.
  - First consumer: `.spw/caches` (`@tree`, `@journal`). Its tree migration runs in `caches-living-tree` after these commits land.

## Files

Hot regions live in the card's `touches` in [wip.spw](./wip.spw).

### Craft guard

Display is already 1461 lines and the Concepts tree 750: audit responsibilities before adding more behavior; size alone does not justify extraction. Navigation is already 465 lines; extract citation inspection instead of expanding its responsibilities. Protocol is 348 lines. Keep new modules below 400 lines and 12 imports; inspect client command size before adding behavior. Disclosure is on demand; no timing or affect constants are introduced.

## Commits

The sequence is `wip.spw` `^["commits"]`.

## Agentic Hygiene

- Rebase target: `main`. The recorded base is in `wip.spw` `^["cache"]`.
- Rebase cadence: check before commit and before merge.
- Hygiene split: none.

## Dependencies

None. Existing CLI resolve already classifies citations; re-check current implementations before promoting older consumer findings to defects.

## Failure Modes

- Unsaved target changes make disk-derived line addresses stale.
- Missing anchors must be distinguished from missing files, while preserving useful file navigation.
- Client fallback must not imply the server inspected a target.
- Consumer scans exclude mounted infrastructure; explicit references into infrastructure remain navigable.
- No consumer identifiers, excerpts, or machine-local paths enter portable implementation fixtures.

## Validation

- Observed by code inspection: fragmentRange reads disk directly; definition and documentLinks both use it. Existing tests only exercise disk-backed targets.
- Existing CLI resolve and parser classifyCitation are implemented, so the historical request for citation classification is not treated as wholly unimplemented.
- Explore: targeted navigation and citation fixtures, including unsaved moves/deletions and quoted prose negative controls.
- Stabilize: LSP and CLI suites, typed client checks, mounted-root exclusion and explicit mount navigation controls.
- Ship: relevant package builds and editor smoke checks; report configured, invoked, observed, and tested separately.
- Fuzz strategy: use bounded malformed citation cases in the targeted suites; repository fuzz scripts are broad wrappers, so do not invent unsupported scope flags.
- Baseline: 15 existing tests pass across outline and fragment-navigation suites; this is not proof of proposed atlas behavior. Exact invocation is retained in evidence-cache.spw.

## Spw Artifact

- `workbench-atlas.spw`: primary design entry; four reader questions, structural and semantic movements, architecture, journeys, and evaluation.
- `consultation.spw`: portable invitations, output contract, disagreement handling, and integration order.
- `evidence-cache.spw`: revisable source observations and actual test results.
- `citation-navigation.spw`: retained detailed candidate slice; its first-slice priority is superseded by the atlas audit gates.
- `wip.spw`: append-only development stream and current routing.

Consultation findings may change the design substantially. No proposal is marked implemented, and no live plugin evaluation has occurred.

## Landed slice

The separately authorized plan-stream lexer repair connects Spw.p to lossless line handling. It preserves punctuation and ordinary stream delimiters; all 777 seed tests, seed typechecking, and targeted lint pass. Atlas, citation freshness, and editor redesign remain proposed.
