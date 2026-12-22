# Spw v0.3.0 Roadmap

## Current: v0.3.0 (March 2026)

**Theme**: monorepo workspace and structural decoupling

Shipped:
- Complete core and runtime contract stubs
- Package boundary documentation (seed, runtime, LSP, CLI)
- Surface/plugin protocol documentation
- Plan archive and triage
- Version bump and release bundle

## Next: v0.4.0 (April 2026)

> Checked 2026-12-21 against `main@f0fb9695`: April passed with no v0.4.0 tag, and every package is still 0.3.0 and private. What has shipped since is dated parser releases. Whether the next name is v0.4.0 or an edition named by year is open in `.agents/plans/respawn-2027` (`?[edition_name]`). Each unchecked line below says where it stands.

**Theme candidates**: runtime extensibility and surface maturity

### Package extraction
- [ ] `spw-seed` publishes independently (own `package.json`, own test suite) — in progress: it has both, and browser builds ship dated, but the package is private (`package-iteration-radius`)
- [ ] `spw-runtime` publishes independently — in progress: same state
- [ ] Cross-package import direction enforced by lint rule — open: `refactor-import-sprawl` `package_dag_check`
- [ ] `spw-lsp` and `spw-cli` consume seed/runtime as workspace dependencies — in progress: both import `@spwashi/spw-seed` and `@spwashi/spw-runtime`, but neither declares them as dependencies

### Runtime
- [ ] Register bank extensibility seams (custom register types) — open: no plan carries it
- [ ] Pipeline stage hooks (before/after parse, normalize, interpret) — open: no plan carries it
- [ ] Runtime telemetry as first-class substrate events — in progress: the substrate emits phase and write events (`substrate.test.ts`)
- [ ] Cache-IR exploration for repeated parse patterns — in progress: parse columns (9ef3d223)

### Surfaces and plugins
- [ ] First concrete plugin implementation (changelog or taxonomy) — open: `first-plugin`
- [ ] Plugin discovery integrated with workspace index — open: after `first-plugin`
- [ ] `.spw` surface for delta tracking and changelog generation — open: no plan carries it

### Documentation architecture
- [ ] `.spw` index surfaces for `packages/` and `surfaces/` strata — open: neither directory has one
- [ ] Contract stubs upgraded from v0.3.0 → v0.4.0 scaffold — blocked on whether there is a v0.4.0
- [ ] Lint check for v0.3.0 contract scaffold (Source Links, Migration Notes, v0.4.0 Candidates) — open: no analyzer checks it

### Editor extensions
- [ ] VS Code extension published to marketplace — open: no publish script or record in this repo; the marketplace was not checked
- [ ] IntelliJ plugin published to JetBrains marketplace — open: same
- [ ] Neovim plugin installable via lazy.nvim / packer — in progress: installs from a local directory with lazy.nvim

### Quality
- [ ] Curriculum plans (HTML/CSS, SVG, terminal/logic) revived or explicitly deferred — open: three plans in planning, no lab built
- [ ] Audit plans (CSS tokens, data attributes, UI models) absorbed into skills or archived — open: three plans in planning
- [ ] Fuzz profile system stabilized for CI integration — in progress: `audit-fuzz-truthfulness` landed; CI runs the build, lint and test suites (4b533589) but no fuzz profile

## Future: v0.5.0+ (May 2026+)

**Theme candidates**:
- Live surfaces: web components bound to `$%[metrics]`
- Collaborative editing: CRDT or git-sync for shared `.spw` state
- Computational plugins: probes that write results back to `.spw` files
