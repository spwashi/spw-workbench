# Plan: <slug>

One-line description. (Card, phase, and next move: [wip.spw](./wip.spw) · index: [../index.spw](../index.spw))

## Goal

Describe the desired end state in 2-5 sentences.

Taste note:
- clarity / correctness / containment / performance / naming / layering / expressiveness

## Scope

- In scope:
- Out of scope:

## Files

Hot regions live in the card's `touches` (and `will_touch`) in [wip.spw](./wip.spw).

Craft guard:
- Flag any file expected to exceed 600 lines or 12 imports.
- Note concept-count concerns if a file would gain multiple responsibilities.

## Commits

The sequence is `wip.spw` `^["commits"]`. One planned commit is one check or one host-visible behavior.

## Agentic Hygiene

- Rebase target: `main`. The recorded base is in `wip.spw` `^["cache"]`.
- Rebase cadence: before commit 1, before merge
- Hygiene split: none

## Dependencies

none

## Failure Modes

(optional — remove this section for trivially-scoped plans)

- Hard: (none identified yet)
- Soft: (none identified yet)
- Non-negotiable: (none identified yet)

## Validation

(optional — remove this section if correctness criteria are obvious)

- Hypotheses: (none yet)
- Negative controls: (none yet)
- Demo sequence: (none yet)

## Spw Artifact

None beyond `wip.spw` yet; create `.agents/plans/<slug>/<slug>.spw` only if the branch earns a distilled artifact.
