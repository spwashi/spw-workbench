/**
 * The reader: what the editor reads from one file, as pure functions a web
 * page can call — the role stream, the outline, the anchors, and highlighted
 * HTML. Text in, products out; no index, no workspace, no git.
 *
 * The parser release bundles this file as reader.min.js, with
 * `@spwashi/spw-seed` pointed at packages/spw-seed/src/reader.ts, so anything
 * imported here must come from that browser-safe slice. The language server
 * calls the same functions, so a page and the editor read a file alike.
 *
 * @see packages/spw-seed/src/reader.ts — the slice of seed this may use
 * @see scripts/release/build-parser-release.ts — the reader variant
 */

import { deixisTable, parse } from '@spwashi/spw-seed'
import { SEMANTIC_TOKENS_LEGEND, roleTokens } from './handlers/semantic-tokens'
import { outlineFromSource } from './handlers/outline'
import type { LspDocumentSymbol } from './types'

export { parse, parseExpression } from '@spwashi/spw-seed'
// A bracket with no close of its own reads as structure; completeness.holes names each open spot to enter.
export type { OpenHole, ParseCompletenessReceipt, ParseStop } from '@spwashi/spw-seed'
// A key with its colon and no value reads as owed its value; completeness.keyHoles lists each one.
export type { KeyHole } from '@spwashi/spw-seed'
// One read of an expression as a reactant: mark roles, charge, edge hands, verdict and holes, and which open key a value goes to. Experimental (spw.reactant/1).
export { readReactant, keyAffinity, REACTANT_SCHEMA } from '@spwashi/spw-seed'
export type { KeyAffinity, Reactant, ReactantAtom, ReactantCounts, ReactantKind, ReactantRole, ReactantVerdict } from '@spwashi/spw-seed'
export { readBias, type BiasEdge, type BiasSign, type BiasTarget } from '@spwashi/spw-seed'
// Slot reading and slot hashing, for pages that lay a line out or rewrite one slot of it
export { readLine, readLineGroups, readRange, readAt, writeLine, writeAt, joinParts, slotHash, SLOT_KEYS, SLOT_NAMES, BONDS } from '@spwashi/spw-seed'
export type { SlotReading, SlotSpan, LinePart, LineCompound, LineGroup, LineGroupJoin, LineGroupsReading, LineChange, SlotHash, SlotKey, PairKey, BondName } from '@spwashi/spw-seed'
// A line said in names (an accessible name, a text face) and a click for every brace. Experimental.
export { spokenLine, unsaid, SPOKEN_NAMES, SPOKEN_NAMES_SITE, SPOKEN_SCHEMA } from '@spwashi/spw-seed'
export { pivotsOf, readFragments, pivotReadCounts, splitMarks, ACT_MARKS, PIVOT_NAMES, PIVOTS_SCHEMA } from '@spwashi/spw-seed'
export { scanPairLabels, pairLabelsAround, pairSound, renderClick, renderPairSound, renderPhrase, wavBytes, labelTimbre, PAIR_SOUND, PAIR_SOUND_SCHEMA, PAIR_LABELS_SCHEMA } from '@spwashi/spw-seed'
export type { SpokenLine, SpokenClause, SpokenNames, SpokenOptions, PairLabelScan, PairClick, PairSound } from '@spwashi/spw-seed'
// The brace sound tuned in one line of Spw, and the pairs a caret leaves and enters. Experimental.
export { readEarcons, writeEarcons, pairMoves, EARCON_WORDS, EARCONS_SCHEMA } from '@spwashi/spw-seed'
// Rests from the source's spacing (=rests[gaps]): each click waits as long as the vacuum before it. Experimental.
export { withRests, restsBetween, REST_SCALE } from '@spwashi/spw-seed'
// The modal voice's tables and events, for a host that renders with its own audio graph instead of samples.
export { TEXTURES, labelPhrase, modalEvents, MODAL_LEVEL_DB } from '@spwashi/spw-seed'
// The wayfind voice's tables and events (=voice[wayfind]): kind on material, edge on contour, depth on medium. Experimental.
export { WAYFIND_TEXTURES, WAYFIND_LADDER, wayfindEvents, wayfindLabelPhrase, mediumCutoff, spanEchoLag, renderWayfindClick } from '@spwashi/spw-seed'
// The address a caret stands at, a line's clauses and clicks in one order, and the crossings of a caret walk. Experimental.
export { addressAt, pairIdentifier, resolvePairName, saidWithClicks, caretWalkCues, ADDRESS_SCHEMA, SAID_WITH_CLICKS_SCHEMA } from '@spwashi/spw-seed'
// The named containers of two regions related by name and nesting, as text and as clicks. Experimental.
export { readContainers, relateContainers, containerPathText, describeContainerRelation } from '@spwashi/spw-seed'
// Partial compilation: foo, foo{, foo.}, foo.], foo.) and foo.> read a part to its phase/slot as plain data or a Spw card. Experimental.
export { PARTIAL_COMPILE_SCHEMA, PART_PHASES, PART_READINGS, compileParts, formatPartCard, parsePartSelector, partSelector, partTable, writePartValue } from '@spwashi/spw-seed'
export type {
  CompiledPart,
  CompiledPartFor,
  PartKind,
  PartMode,
  PartPhase,
  PartReading,
  PartRef,
  PartReference,
  PartScene,
  PartSelector,
  PartTable,
  PartTableOptions,
  PartValue,
  SelectorReading,
  WrittenReference,
} from '@spwashi/spw-seed'
export { readResonanceRegion, compareResonanceRegions, regionResonance, resonanceClicks } from '@spwashi/spw-seed'
export type { WayfindEvent, WayfindKind, WayfindTexture, SurfaceAddress, AddressSegment, SaidWithClicks, SaidWithClickItem, CaretWalkStep } from '@spwashi/spw-seed'
export type { ContainerReading, ContainerRelation, NamedContainer, RegionResonance, ResonanceRelation } from '@spwashi/spw-seed'
// Glyph classes read from the lexer's tables: each glyph's class at each position it reads in (glyph physics). Experimental.
export { GLYPH_CLASSES, GLYPH_TABLE, UNCLASSIFIED, glyphReadings, glyphClassAt, glyphsOfClass } from '@spwashi/spw-seed'
export type { GlyphClass, GlyphPosition, GlyphReading } from '@spwashi/spw-seed'
// A settings line (^board{ … }, ?find[id]{ … }, ^ear{ … }) read against a host's own vocabulary. Experimental.
export { readSettingsLine, writeSettingsLine, readSettingsTerms, SETTINGS_LINE_SCHEMA } from '@spwashi/spw-seed'
// A written number read whole: sign, exponent, ratio, percent, range and unit. Experimental.
export { readNumberForm, isNumberForm, settingNumber, NUMBER_FORM_SCHEMA } from '@spwashi/spw-seed'
export type { NumberForm } from '@spwashi/spw-seed'
// Quantities, derivations, and a settings line as CSS custom properties. Experimental.
export { readQuantity, readDerivation, UNITS, writeCssProperties, cssDeclarations, QUANTITY_SCHEMA, CSS_PROPERTIES_SCHEMA } from '@spwashi/spw-seed'
export type { Quantity, Dimension, Derivation } from '@spwashi/spw-seed'
export type { SettingsLine, SettingsVocabulary, SettingWord } from '@spwashi/spw-seed'
export type { ModalEvent, Texture } from '@spwashi/spw-seed'
export type { EarconReading, EarconProblem, PairMove, PairSoundSettings } from '@spwashi/spw-seed'

/** One token of the role stream, with its role and modifiers by name. */
export interface RoleSpan {
  /** 0-based line. */
  line: number
  /** 0-based character within the line. */
  char: number
  length: number
  /** A semantic token type from the legend: operator, string, commitRef, … */
  role: string
  modifiers: string[]
}

export interface ReadOptions {
  /** The file's workspace-relative path; plan streams read landed commit refs from it. */
  path?: string
}

/** The role stream the editor paints, token by token. */
export function roles(text: string, options: ReadOptions = {}): RoleSpan[] {
  const { tokenTypes, tokenModifiers } = SEMANTIC_TOKENS_LEGEND
  return roleTokens(text, options.path).map((token) => ({
    line: token.line,
    char: token.char,
    length: token.length,
    role: tokenTypes[token.type] ?? 'unknown',
    modifiers: tokenModifiers.filter((_, bit) => (token.modifiers & (1 << bit)) !== 0),
  }))
}

/** The outline the editor shows: frames, anchors, and wonders as nested symbols. */
export function outline(text: string): LspDocumentSymbol[] {
  return outlineFromSource(text)
}

/** A `#>name` anchor and where it sits, 0-based like the role stream. */
export interface AnchorSpan {
  name: string
  line: number
  char: number
}

/** Every anchor a file declares, in the order the parser binds them. */
export function anchors(text: string): AnchorSpan[] {
  const ast = parse(text, { eventPolicy: 'none' }).ast
  if (!ast) return []
  return [...deixisTable(ast)].map(([name, binding]) => ({
    name,
    // Seed spans are 1-based; the reader is 0-based throughout.
    line: Math.max(0, binding.particle.span.start.line - 1),
    char: Math.max(0, binding.particle.span.start.column - 1),
  }))
}

const HTML_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => HTML_ESCAPES[ch]!)
}

/**
 * The file as HTML, each role a span: `<span class="spw-operator spw-declaration">{</span>`.
 * Text outside every role stays plain, escaped. A page styles the classes; the
 * editor's colours are not baked in, so a site keeps its own theme.
 */
export function highlightHtml(text: string, options: ReadOptions & { classPrefix?: string } = {}): string {
  const prefix = options.classPrefix ?? 'spw-'
  const byLine = new Map<number, RoleSpan[]>()
  for (const span of roles(text, options)) {
    const line = byLine.get(span.line)
    if (line) line.push(span)
    else byLine.set(span.line, [span])
  }
  return text.split('\n').map((lineText, index) => {
    let out = ''
    let col = 0
    for (const span of byLine.get(index) ?? []) {
      if (span.char < col) continue
      out += escapeHtml(lineText.slice(col, span.char))
      const classes = [span.role, ...span.modifiers].map((name) => `${prefix}${name}`).join(' ')
      out += `<span class="${classes}">${escapeHtml(lineText.slice(span.char, span.char + span.length))}</span>`
      col = span.char + span.length
    }
    return out + escapeHtml(lineText.slice(col))
  }).join('\n')
}

export { previewQuestionFold, applyQuestionFold, type QuestionSelection, type QuestionView, type QuestionFold } from '@spwashi/spw-seed'
export {
  formatSpw, inspectForm, produceNormalizedSourceProducts, SOURCE_NORMALIZE_PRODUCT,
  type DesugarRewriteSpan, type DesugarRule, type FormBinding, type FormInspection,
  type NormalizationFocus, type ONFSpanEntry, type ONFSpanStatus, type SourceNormalizationData, type SourceOccurrence,
} from '@spwashi/spw-seed'
export {
  FILE_FACTS_PARSER_VERSION,
  FILE_FACTS_SCHEMA,
  RESIDUE_SCHEMA,
  FileFactsStore,
  extractFileFacts,
  factsDeclaresAnchor,
  fileFactsCacheKey,
  type DependentAliasRecord,
  type ExtractFileFactsOptions,
  type FileAliasFact,
  type FileAnchorFact,
  type FileAnchorKind,
  type FileClaimFact,
  type FileFactsCacheKey,
  type FileFactsIR,
  type FileFactsLookupResult,
  type FileFactsStoreStats,
  type FileMeasureFact,
  type FilePathCitationFact,
  type FileReferenceFact,
  type FileWonderFact,
  type ResidueIR,
  type UndatedStreamEntryResidue,
} from '@spwashi/spw-seed'
export {
  ancestryAtOffset,
  collectContainers,
  containerTokens,
  indexTokenBrackets,
  readActChain,
  type ASTAncestry,
  type ActChainStep,
  type ActChainView,
  type BracketSide,
  type ContainerTokenEdges,
  type IndexedContainer,
  type SelectionStep,
  type TokenBracketIndex,
} from '@spwashi/spw-seed'
export {
  buildLexerDispatch,
  describeLexerDispatch,
  type LexDispatchEntry,
  type LexDispatchRule,
  type LexerDispatchTable,
} from '@spwashi/spw-seed'
export {
  CONTAINER_BOUNDARIES,
  asUniformContainer,
  fillTypedHole,
  invertPermutation,
  isContainerNode,
  permuteShells,
  readPairedShells,
  readShellStack,
  reverseShells,
  type ContainerBoundaryDescriptor,
  type ContainerCloseDelimiter,
  type ContainerJoinSpan,
  type ContainerNode,
  type ContainerOpenDelimiter,
  type ExplicitSpanTarget,
  type PairedShellsView,
  type ShellStack,
  type ShellTextEdit,
  type ShellTransformResult,
  type UniformContainer,
  type UniformContainerKind,
} from '@spwashi/spw-seed'
