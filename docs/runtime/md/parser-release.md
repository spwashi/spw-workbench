# Parser Releases

A parser release is a dated, immutable set of browser parser builds cut from one workbench revision. The workbench builds it; spw.quest serves it for other sites to import.

## Names

Every cut is a folder named for a release day, in one of three shapes:

| Name | Kind | Cut with |
|------|------|----------|
| `2026.10.13` | release | `--release 2026.10.13` |
| `2026.10.13-pre.N` | prerelease, tried before the day | `--pre --target 2026.10.13` |
| `2026.10.13-patch.N` | patch, a fix to a published day | `--patch --target 2026.10.13` |

Within a day the order is `pre.1 … pre.N`, then the release, then `patch.1 … patch.N`; across days, by day. This is not semver's order (semver would sort `-patch.N` before the day), so spw.quest orders names itself.

## Command

```bash
npm run bundle:parser -- --release YYYY.MM.DD [--allow-dirty] [--out DIR]
npm run bundle:parser -- --pre --target YYYY.MM.DD [--allow-dirty] [--out DIR]
npm run bundle:parser -- --patch --target YYYY.MM.DD [--allow-dirty] [--out DIR]
npm run test:parser-release     # node:test: builds into temp dirs and checks the contract
```

- `--release` is a calendar day written `YYYY.MM.DD`. A day is cut once.
- `--pre` and `--patch` take the day from `--target` and number the cut among that day's cuts of the same kind. The same revision cut again keeps its number; any other revision takes the next one.
- `--allow-dirty` builds from an uncommitted tree; the manifest and every stamp then say `"dirty": true`. Without it, a dirty tree is refused.
- To cut from a checkout that holds other work, run the builder in a clean checkout of the commit: `npm run spw -- vcs at <sha> -- node --import tsx scripts/release/build-parser-release.ts --release YYYY.MM.DD --out {origin}/release/parser`. Workspace packages resolve inside the tree being built, and the builder refuses a source from outside it.
- `--out` replaces the default `release/parser` root (gitignored).

## Layout

```
release/parser/<name>/
  parser.js             the default: byte-identical to full.min.js
  full.min.js           parse, parseExpression, SPW_PARSER_BUILD (minified, no map)
  full.debug.js         same exports, unminified
  full.debug.js.map     external map, linked by a relative sourceMappingURL
  lite.min.js           the scanner (packages/spw-seed/src/lite.ts) + SPW_PARSER_BUILD
  lite.debug.js(.map)
  reader.min.js         roles, outline, anchors, highlightHtml, the slot reader, spokenLine, pairSound, readEarcons, pairMoves, addressAt, regionResonance, readBias, partTable, parse, parseExpression + SPW_PARSER_BUILD
  reader.debug.js(.map)
  workbench.min.js      seed's whole API, the runtime (runSpw, hot sessions), the reader, formAt and formHover + SPW_PARSER_BUILD
  workbench.debug.js(.map)
  <variant>.<form>.d.ts the types TypeScript finds beside each script (full.min.d.ts, reader.debug.d.ts, …)
  <variant>.types.d.ts  every module those types reach, one file per variant
  parser.d.ts           byte-identical to full.min.d.ts
  manifest.json         schema spw.parser-release/2
```

`full` keeps the export surface of the site's old `spw-workbench-parser.js` bundle, so existing imports keep working. `lite.min.js` must fit 5 KiB: the 4 KiB scanner budget from `build-js-dist.ts` plus room for the banner and stamp.

`reader` is what the editor reads from one file, as functions a page can call (packages/spw-lsp/src/reader.ts):

- `roles(text, { path })`: the role stream the language server sends as semantic tokens, one `{ line, char, length, role, modifiers }` per token, 0-based. A `path` under `.agents/plans/` reads landed commit refs as `commitRef`; any other hash-shaped run is `hashlike`.
- `outline(text)`: the document symbols the editor shows.
- `anchors(text)`: each `#>name` and where the parser binds it.
- `readReactant(text)` reads one expression as a reactant: each mark's role, the charge, the hands free at each edge, a verdict, and the bracket and key holes from the parse. `keyAffinity(value, holder)` says which open key a value goes to and why. `KeyHole` and the `Reactant` types come with them. Experimental (`spw.reactant/1`).
- `readBias(node)` reads a bias operation from the parsed tree and returns its anchor, axis, ordered targets, sign, and valence. Other nodes return `null`.
- `highlightHtml(text, { classPrefix })`: the file as escaped HTML, each role a span with classes such as `spw-keyword spw-declaration`. A site styles the classes; no colours are baked in.
- `spokenLine(text, { names, ends, counts, word })`: one line said in the names of its parts, as `{ text, clauses, unread }`. `~garden[care]{seed, water}` gives `potential garden, mode care, definition, list of 2: seed, water`, a string for an accessible name or a text face. Each clause carries the span it says. `SPOKEN_NAMES` and `SPOKEN_NAMES_SITE` are the two word tables; a page may pass its own. Experimental (`spw.spoken/1`), and heard by nobody yet.
- `scanPairLabels(text)`, `pairSound(scan)`, `renderPairSound(sound)`, `wavBytes(samples)`: a click for every brace, as numbers a page hands to an oscillator or as samples. A pair label sets the timbre, a close is its open backward, and an edge with no partner carries a rough tone. Experimental (`spw.pair-labels/1`, `spw.pair-sound/1`).
- `readEarcons(text)`, `writeEarcons(settings)`, `pairMoves(scan, from, to, settings)`: the brace sound tuned in one line of Spw, `^ear{ %body[392] %frame[523] %scene[659] %step[2] %ms[45] =rough[off] }` (a number led by `%`, a choice by `=`, as a story consumer's board line writes them), read to the settings `pairSound` takes, with every number held to a range and every word it cannot use reported; and, for a caret moving from one offset to another, the pairs it left (innermost first, each with its close's click), the pairs it entered (outermost first, each with its open's click), and the innermost pair it sits in. Experimental (`spw.earcons/1`).
- `=voice[modal]` in an ear line picks a second voice for the clicks, modelled on struck objects. `{ }` rings as a bar, `[ ]` as a string and `( )` as a drum skin. A label plays as a short phrase, and a close is struck, damped and plays its open's events backward. Every click is set to one level (`%level`, RMS dB). `TEXTURES`, `labelPhrase` and `modalEvents` give a host the same events to render with its own audio graph. Without the word, every click renders as before.
- `=voice[wayfind]` picks a third voice that gives each part of a brace one dial (docs/theory/spw/wayfinding.spw). Kind is the material and how it is set going: `{ }` a bar under a mallet, `[ ]` a plucked string, `( )` a skin, and `< >` a glass ping held ready for angle pairs. An open glides up 3 semitones, and a close glides down 3 and is damped 2.8 times harder. Depth is a low-pass medium: 18 kHz at depth 0, 5.2 kHz at depth 1, falling to a 1.25 kHz floor at depth 7. A label plays as a phrase on a 15-rung ladder derived from the whole label, so `cat` and `cut` differ. `=labels[off]` leaves the name to speech, `%echo` repeats a multi-line open, and `%low` and `%high` record the band a listener hears. `WAYFIND_TEXTURES`, `WAYFIND_LADDER`, `wayfindEvents` and `wayfindLabelPhrase` give a host the same events for its own audio graph.
- `addressAt(text, offset)`: the nearest `#>` anchor above an offset and the names of the pairs that hold it, outermost first, as `#>plan › open › heard`. `saidWithClicks(line)` puts a line's spoken clauses and its clicks in one order, never sounding a click inside a clause. `caretWalkCues(text)` walks a caret across every brace edge and gives the pairs left and entered and the address at each stop. Experimental (`spw.address/1`, `spw.said-with-clicks/1`).
- `readContainers(text)`, `relateContainers(a, b)`, `describeContainerRelation(relation)`: the named containers of two regions related by name and nesting, as shared, moved, changed kind, added, removed or ambiguous. `regionResonance(reference, candidate)` gives the same relations with clicks, and `resonanceClicks(relation)` gives the cue for one relation. A region that is not a whole, noncrossing brace tree gives no relations. Together these add about 6 KB to `reader.min.js` (2 KB gzipped).
- `withRests(source, sound)`: each click carries the strongest gap class the source crosses since the brace before it, and `renderPairSound` under `=rests[gaps]` rests half, one, two or four gaps for tight, open, cadence and episode. `GLYPH_TABLE`, `glyphReadings(glyph)`, `glyphClassAt(glyph, position)` and `glyphsOfClass(class)`: glyph physics' classes (matter, vacuum, act, join, bound, particle) read from the lexer's tables, one reading per position a glyph takes. Experimental (`spw.glyph-classes/1`).
- `partTable(text, { path })`, `compileParts(text, selector, { path })`, `parsePartSelector(selector)`, `writePartValue(value)`, `formatPartCard(part)`: a part of a surface read as far and through the slot its selector asks, as plain data or a Spw card a host keeps by key. `foo` finds the part (`lex`), `foo{` opens its direct parts (`parse`), `foo.}` reads its body into plain data with a content hash (`semantic`), `foo.]` reads its mode (head, operator, label, head frame, `~#` notes; 0 parses when no `~#` appears), `foo.)` reads its scene (holders, `#>` anchor, siblings; 0 parses), and `foo.>` reads its references resolved against local parts (0 parses when no `@` or `~` appears). A dotted path picks one part: `door{` opens every door, `hosts.door{` the one in hosts, and the second door is `door[2]`. Opening a part parses its own text under the surface's dialect, and a part read alone reads as it does in place (`table.parses` counts what was paid). A form the reading does not read is kept as `{ "~": source }`. Experimental (`spw.partial-compile/1`).
- `parse` and `lex` keep errors and warnings unless a trace is asked for (`eventPolicy: 'trace'`): the rule trace cost about six times the parse. A host that passed `eventPolicy: 'none'` or `'diagnostics'` to stay fast can stop passing it.
- Seed and the runtime declare `"sideEffects": false`, so a bundler drops the modules a host never calls; cutting the same revision with and without it, `full.min.js` went from 97,762 to 85,901 bytes and `reader.min.js` from 162,735 to 159,606 with the glyph classes added.

`workbench` is everything that runs without node: seed's whole package (parsing, formatting, fingerprints, geometry, measures, quests), the runtime's root (`runSpw`, `createHotSession`, the pipeline), the reader functions, and caret form context: `formAt(text, { line, character })` returns the node, label, coupling, and mobility rewrites the editor's form hover reads, and `formHover` returns that hover as Markdown. Seed hashes with a synchronous SHA-256 over UTF-8 bytes (`sha256Hex`, the same digest node:crypto gives), so no stored hash changed when seed left node:crypto. The runtime's filesystem surface, mount resolution and composition evaluation, lives at `@spwashi/spw-runtime/node` and stays out. About 411 KB minified, 125 KB gzipped; `reader` stays the small choice for a page that only highlights.

The reader build points `@spwashi/spw-seed` at `packages/spw-seed/src/reader.ts`, the slice of seed that never reaches a node built-in. Anything needing the workspace, git or the runtime (cross-file definitions, commit links, plan streams, probes) stays with the language server. `packages/spw-lsp/src/__tests__/reader.test.ts` holds the reader to the server, token for token, and fails if a node built-in reaches it.

Every script exports a frozen `SPW_PARSER_BUILD` stamp: `package`, `version`, `commit` (12 hex), `source`, `release` (the folder name), `variant`, `form`, and `prerelease: true`, `patch: true` or `dirty: true` when they apply. `parser.js` is the same bytes as `full.min.js`, so its stamp says `full`/`min`.

## Types

Every script ships types generated from the entry it bundles, never written by hand (scripts/release/release-types.ts). One declaration program covers all four entries; each variant then gets two files:

- `<variant>.<form>.d.ts`, the facade TypeScript resolves for `./<variant>.<form>.js`: the entry's own exports and a `SPW_PARSER_BUILD` whose type is the script's stamp as literals, so `SPW_PARSER_BUILD.variant` is `'reader'` and not `string`.
- `<variant>.types.d.ts`, every module the entry reaches as an ambient `declare module "spw-release:<release>/<variant>/…"`, referenced by the facade. The names carry the release and the variant, so a host can vendor two variants of one cut, or one variant of two cuts to compare them, and no module is declared twice.

A variant's workspace aliases resolve its types the way they resolve its bundle: the reader's types read seed through `packages/spw-seed/src/reader.ts`. A host vendors the script, its facade and its `.types.d.ts` side by side and compiles with `moduleResolution: "bundler"`; no node types are needed. `test:parser-release` compiles a strict host with no node types and library checks on against every variant, and holds each facade to exactly the values its script exports. The types are larger than the scripts (about 600 to 730 KB per variant, 165 to 200 KB gzipped) because they keep every comment; nothing of them reaches a page.

`manifest.json` names the cut (`name`, `kind`, `day`, and `pre` or `patch` as a number), the workbench package, version and 40-hex revision, the `spw-seed` version as `grammar`, the default file (`parser.js`), and one entry per file (maps, types and the aliases included; a facade has `kind: "types"` with its variant and form, a variant's modules `kind: "declarations"`) with `bytes`, `sha256` and an SRI `integrity` (`sha384-…`).

## Inspecting a form before evaluation

In the December workbench candidate, evaluating `$[form]{=rain{1}}` returns a quotation without writing. Evaluating `?{=rain{1}}` can still write while testing the condition. Use a parse card to display arbitrary source without dispatching it, including on older builds.

```js
import { createHotSession, produceNormalizedSourceProducts } from './workbench.min.js'

const session = createHotSession({ channel: 'trial' })
const card = session.inspect('?{=rain{1}}', { parseEventPolicy: 'none' })
if (card.parse.completeness.complete) console.log(card.parse.ast)

const source = '?{remember{remember{rain}}}'
const products = produceNormalizedSourceProducts(source, { at: 11, eventPolicy: 'none' })
console.log(products.at(-1).data.focus)
```

Inspection can populate a cache and report existing substrate activity. Only show a value or runtime trace from an explicitly selected evaluation. The normalization example requires a build exporting `produceNormalizedSourceProducts` (added after 2026.11.13).

The focused identifier occupies UTF-16 offsets [11,19). To ask about the whole memory, select the enclosing Expression [11,25). Wrapping it in `?{…}` moves that expression to [13,27). Reparse the entire candidate. Keep both selections with their exact document versions and discard a preview if its source changes. When preparation rewrites the text, respect `spanMapping: "unmapped"`. Prepared offsets cannot safely edit authored text.

## Formatting and inspecting a written form

In builds exporting `formatSpw`, both reader and workbench preserve attachment and mark placement. The formatter checks token values and the parse tree after adjusting horizontal space. It returns the original text on an incomplete read, dialect preprocessing or a failed comparison. Hosts can pass their own proposed layout as the second argument.

```js
import { formatSpw, inspectForm, produceNormalizedSourceProducts } from './reader.min.js'

formatSpw('maya@cut[ rough ]{rain}') // maya@cut[rough]{rain}
formatSpw('remember{rain}?', 'remember{rain} ?') // remember{rain}?
const answer = inspectForm('.[body.name]{$[form]{maya@cut[soft]{?remember{rain}}}}')
const products = produceNormalizedSourceProducts('proof{ @signals, @signals }', { occurrences: true })
```

Recompute occurrence spans on the returned text before moving a selection. A repeated word alone cannot identify which occurrence the author selected.

## Previewing a question around a noun (experimental)

In builds exporting `previewQuestionFold`, the reader and workbench can wrap one identifier-led expression without evaluating it. Pass the selected word or the whole expression with the exact source it came from. All offsets are half-open UTF-16 ranges.

```js
import { previewQuestionFold, applyQuestionFold } from './reader.min.js'

const source = '?{remember{remember{rain}}}'
const plan = previewQuestionFold(source, { source, start: 11, end: 19 })
if (plan.status === 'ready') {
  const next = applyQuestionFold(source, plan)
  // next.source is ?{remember{?{remember{rain}}}}
  // next.selection is [13,21). The new question at 11 sits inside the question at 0.
  const restored = applyQuestionFold(next.source, plan, 'undo')
  console.log(restored.selection) // { start: 11, end: 19 }
}
```

A host should pass the live document text at each apply or undo. For a textarea, read offsets and source from the same control because its value normalizes CRLF to LF. A mismatch returns `null`. Keep the plan with the document it belongs to. The guard compares text and cannot detect an intervening edit that restored identical text.

For text search, `previewQuestionFold(source, 'remember')` returns `ambiguous` with two choices. Show the ranges and pass the chosen entry back as the second argument. A stale choice, incomplete parse, dialect rewrite, missing match or invalid candidate yields no edit.

## Inspecting written forms (experimental)

The workbench bundle exports `inspectForm`. It reads one expression, optionally removes one `$[form]` quotation and answers a structural question without running the program.

```js
const source = '.[body.name]{$[form]{maya@cut[rough]{?remember{rain}}}}'
const result = workbench.inspectForm(source)
if (result.status === 'read' && result.selection?.span) {
  const { start, end } = result.selection.span
  console.log(source.slice(start.offset, end.offset)) // remember
}
```

Offsets count UTF-16 code units with an exclusive end. A missing role yields `missing`. Multiple roots yield `ambiguous` with their ranges. Check for `invalid-selector`, `incomplete` and `unmapped` before offering an edit. Dialect preparation can change coordinates. Use `frames.label` or `args.0.frames.value` for fields of the normalized form. Only own properties and numeric array indices participate.

For a whole document, pass `{ occurrences: true }` to `produceNormalizedSourceProducts` and read `data.occurrences` on the normalization product. A row with an empty `onf` array has no argument path. The index is absent when original coordinates cannot be established.

The December candidate supports `maya@cut[rough]{?remember{rain}} -> $[form] -> .[body.word]` in both inspection and evaluation. Both select `remember`. The quotation protects all preceding stages. Use inspection for arbitrary source on older builds. See [the paired readings](../../learn/perspective-and-form.md).

## Immutability

- Published files never change. If a rebuild's bytes differ from what a name already holds, the build is refused. For a release day, the refusal says to cut a patch.
- Rebuilding the same name from the same clean revision produces identical bytes and does nothing.
- A prerelease is not promoted by renaming: on release day, `--release YYYY.MM.DD` from the same revision cuts files whose stamps name the release. The manifests' revisions match.

## On spw.quest

- `/parser/<name>/` serves any cut; dated paths cache for a year.
- `/parser/latest.js` is the newest release or patch; `/parser/next.js` is the newest prerelease. Both are short-cached and for trying, not for importing.
- Releases and patches are tracked in the site's git; prereleases deploy from gitignored assets and can be pruned.
- `?parser=next|latest|<name>` on the guide runs that parser for one visitor.
