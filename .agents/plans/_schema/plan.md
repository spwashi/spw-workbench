# Plan Schema

Every agent feature branch has two artifacts at `.agents/plans/<slug>/`:

- **PLAN.md** — pre-flight scope; filed before any code is written
- **wip.spw** — opens with the plan's **card** (lane glyph, phase, gist, touches, entry, next), then the running development stream; updated throughout and may remain as retained operational memory after merge

See `_schema/wip.spw` for the wip.spw convention, the card, phases, lane glyphs, and edges.
`.agents/plans/index.spw` is the flat projection of every card (`npm run spw:plan:index -- --write`).

---

## Required Sections

### `# Plan: <slug>`

One-line description. Should match the branch name intent.

---

### `## Goal`

2–5 sentences. What is the desired end state? What quality bar or craft concern
does this address? Write for a curious stakeholder, not just the implementer.

Include a **taste note** — which design quality is being improved:
clarity, correctness, containment, performance, naming, layering, or expressiveness.

---

### `## Scope`

- **In scope**: ...
- **Out of scope**: ...

Be explicit about boundaries. Sustainable development means saying no to scope creep.

---

### `## Files`

Hot regions live in `wip.spw` card `touches` (and `will_touch` for paths not yet on
disk). Point at `touches` here rather than duplicating a `[MOD]` / `[NEW]` / `[DEL]`
inventory that drifts. Only name individual paths here when calling out a craft
guard or boundary finer than `touches`, and use repo-relative paths only (never
machine-local absolute paths such as `/Users/...`).

### Craft guard

Flag any file that would exceed 600 lines or 12 imports after changes.
Note concept-count concerns (file has multiple responsibilities).

---

### `## Commits`

One line: the sequence is `wip.spw` `^["commits"]`. Do not copy it here.
A planned commit is one check, one host-visible behavior, or one module with one
reason to change. Sigils and eviction (`~#dropped(name)` in `^["done"]`) follow
`_schema/wip.spw`.

---

### `## Agentic Hygiene`

Required for every feature branch plan.

Document:

- **Rebase target**: `main` (or `origin/main`); the recorded base SHA lives in `wip.spw` `^["cache"]` (`~#base_ref`) — do not hardcode a second copy here
- **Rebase cadence**: before commit 1 and before merge
- **Hygiene split**: whether unrelated branch drift exists and how it will be isolated

Use `main@<sha>` or `origin/main@<sha>` in `wip.spw` `^["cache"]` only when the
commit is still reachable on the current rewritten mainline. If the plan needs to
preserve a lore-era or otherwise historical basis that is not on current `main`,
record it explicitly as a historical baseline instead of labeling it as `main`.

Example:

```
## Agentic Hygiene

- Rebase target: `main`. The recorded base is in `wip.spw` `^["cache"]`.
- Rebase cadence: before commit 1, before merge
- Hygiene split: none
```

If unrelated files are present in `main...feature/<slug>` and are out of scope,
they must be moved into a dedicated hygiene branch or explicitly deferred.

---

### `## Dependencies`

Other feature branches or plan slugs that must be merged first.
Write `none` if standalone. Mirror them as `needs` refs in wip.spw `^["edges"]` so the
index and editors can follow them.

---

### `## Failure Modes` *(optional but encouraged)*

Name what can go wrong. Plans that own their failure surface before implementation
tend to produce better recovery behavior. Three classes:

- **Hard**: prevents the feature from working at all
- **Soft**: degraded states the system should handle without user intervention
- **Non-negotiable**: invariants that must hold regardless (no data loss, no silent failure, etc.)

Even a short section is valuable. Skip only for trivially-scoped plans.

---

### `## Validation` *(optional)*

What must the plan prove before it ships? Useful for plans with non-obvious
correctness criteria or plans that affect multiple subsystems.

- **Hypotheses**: claims that need empirical verification
- **Negative controls**: things that must remain unchanged as a side effect
- **Demo sequence**: the path that exercises the feature end-to-end

---

### `## Spw Artifact` *(optional)*

If this work warrants a distilled `.spw` commentary (novel abstraction, design
decision worth recording), describe it here. `wip.spw` is always present and may
remain as durable operational memory, but it is still the working stream. The
optional artifact here is a clean, distilled record intended to endure beyond
branch procedure.

If no separate distilled artifact is warranted, say so explicitly:

```
None beyond `wip.spw`; the branch memory is the retained operational surface.
```

```
.agents/plans/<slug>/<slug>.spw
```

---

## Multi-agent Coordination

When two plans share files, the later-merged branch must note the conflict risk
under `## Dependencies`. The reviewing human resolves ordering at merge time.
