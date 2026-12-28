/**
 * The browser-safe slice of seed a reader needs: lexing, parsing, token
 * filters, and the particle tables. Nothing here reaches a node built-in, so
 * the parser release can bundle the editor's reading functions on top of it;
 * the package index stays the full surface for node consumers.
 *
 * @see packages/spw-lsp/src/reader.ts — the reading functions built on it
 */

export { lex } from './lexer/lex'
export { DEFAULT_REVISION_ID_FORMS, REVISION_ID_FORMS, revisionIdForm, type RevisionIdForm } from './lexer/commit-ref'
export { parse, parseExpression } from './parser'
// The editor's index and selectors name these types; the reader build's types resolve them here.
export type { ParseOutput } from './parser'
// A bracket with no close of its own reads as structure with a hole; a host enters the hole at its open.
export type { OpenHole, ParseCompletenessReceipt, ParseStop } from './parser'
// A key with its colon and no value reads as owed its value; the receipt lists it under keyHoles.
export type { KeyHole } from './parser'
export { significantTokens } from './types/token'
export { deixisTable, type ParticleMix } from './canonical/particles'
export { readBias, type BiasEdge, type BiasSign, type BiasTarget } from './canonical/read-bias'
export { slotHash } from './canonical/slot-hash'
export type { SlotHash, SlotHashOptions } from './canonical/slot-hash'
export {
  readLine,
  readLineGroups,
  readAt,
  readRange,
  writeLine,
  writeAt,
  joinParts,
  SLOT_KEYS,
  SLOT_NAMES,
  BONDS,
} from './line'
export type { SlotReading, SlotSpan, LinePart, LineCompound, LineGroup, LineGroupJoin, LineGroupsReading, LineChange, SlotKey, PairKey, BondName } from './line'
// A line said in names, and a click for every brace: for a page that gives a line an accessible name or a sound.
// Both are experimental (spw.spoken/1, spw.pair-sound/1) and may change.
export { SPOKEN_NAMES, SPOKEN_NAMES_SITE, SPOKEN_SCHEMA, spokenLine, unsaid } from './experimental/spoken'
// One read of an expression as a reactant: mark roles, charge, edge hands, verdict and holes (experimental, spw.reactant/1).
export { REACTANT_SCHEMA, keyAffinity, readReactant } from './experimental/reactant'
export type { KeyAffinity, Reactant, ReactantAtom, ReactantCounts, ReactantKind, ReactantPocket, ReactantRole, ReactantSlots, ReactantVerdict } from './experimental/reactant'
export { ACT_MARKS, PIVOTS_SCHEMA, PIVOT_NAMES, pivotReadCounts, pivotsOf, readFragments, splitMarks } from './experimental/pivots'
export type { Bond as PivotBond, Fragment as PivotFragment, Pivot, PivotKind, PivotNames, PivotOptions, PivotReadBack } from './experimental/pivots'
export type { SpokenClause, SpokenLine, SpokenNames, SpokenOptions, SpokenRole } from './experimental/spoken'
export { PAIR_LABELS_SCHEMA, scanPairLabels, pairLabelsAround } from './experimental/pair-labels'
export type { BraceEdge, BracePair, PairLabelScan } from './experimental/pair-labels'
export { PAIR_SOUND, PAIR_SOUND_SCHEMA, labelTimbre, pairSound, renderClick, renderPairSound, renderPhrase, wavBytes } from './experimental/sound/pair-sound'
export type { PairClick, PairSound, PairSoundSettings } from './experimental/sound/pair-sound'
export { EARCON_WORDS, EARCONS_SCHEMA, pairMoves, readEarcons, writeEarcons } from './experimental/sound/earcons'
export { REST_SCALE, restsBetween, withRests } from './experimental/sound/rests'
export { GLYPH_CLASSES, GLYPH_TABLE, UNCLASSIFIED, glyphClassAt, glyphReadings, glyphsOfClass } from './experimental/glyphs/classes'
export type { GlyphClass, GlyphPosition, GlyphReading } from './experimental/glyphs/classes'
export type { EarconProblem, EarconReading, PairMove } from './experimental/sound/earcons'
export { MODAL_LEVEL_DB, TEXTURES, labelPhrase, modalEvents } from './experimental/sound/modal-sound'
export { WAYFIND_LADDER, WAYFIND_TEXTURES, mediumCutoff, renderWayfindClick, spanEchoLag, wayfindEvents, wayfindLabelPhrase } from './experimental/sound/wayfind-sound'
export { ADDRESS_SCHEMA, addressAt, pairIdentifier, resolvePairName } from './experimental/address'
// Partial compilation: foo, foo{, foo.}, foo.], foo.) and foo.> read a part to its phase/slot as plain data or a Spw card.
export { PARTIAL_COMPILE_SCHEMA, PART_PHASES, PART_READINGS, compileParts, parsePartSelector, partSelector, partTable } from './experimental/partial-compile'
export { writePartValue } from './experimental/part-reading'
export { formatPartCard } from './experimental/part-card'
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
} from './experimental/partial-compile'
export { containerPathText, describeContainerRelation, readContainers, relateContainers } from './experimental/container-relations'
export { SAID_WITH_CLICKS_SCHEMA, caretWalkCues, saidWithClicks } from './experimental/sound/wayfind'
export { compareResonanceRegions, readResonanceRegion, regionResonance, resonanceClicks } from './experimental/sound/region-resonance'
export type { RegionContainer, RegionResonance, ResonanceRegion, ResonanceRelation } from './experimental/sound/region-resonance'
export type { ExcitationKind, WayfindEvent, WayfindKind, WayfindTexture } from './experimental/sound/wayfind-sound'
export type { AddressSegment, SurfaceAddress } from './experimental/address'
export type { ContainerPath, ContainerReading, ContainerRelation, NamedContainer } from './experimental/container-relations'
export type { CaretWalkStep, SaidWithClickItem, SaidWithClicks } from './experimental/sound/wayfind'
// A settings line read against a host's own vocabulary (spw.settings-line/1, experimental).
export { SETTINGS_LINE_SCHEMA, readSettingsLine, readSettingsTerms, settingNumber, writeSettingsLine } from './experimental/settings-line'
export { NUMBER_FORM_SCHEMA, isNumberForm, readNumberForm } from './experimental/number-form'
// Quantities with dimensions, derivations between words, and a settings line written as CSS custom properties.
export { QUANTITY_SCHEMA, UNITS, readDerivation, readQuantity } from './experimental/quantity'
export type { Derivation, Dimension, Quantity } from './experimental/quantity'
export { CSS_PROPERTIES_SCHEMA, cssDeclarations, writeCssProperties } from './experimental/css-properties'
export type { NumberForm, NumberProblem } from './experimental/number-form'
export type { SettingsLine, SettingsProblem, SettingsTerm, SettingsVocabulary, SettingWord } from './experimental/settings-line'
export type { ModalEvent, Texture } from './experimental/sound/modal-sound'
export type { Token } from './types'
export type { ASTNode } from './types/ast'

export { previewQuestionFold, applyQuestionFold, type QuestionSelection, type QuestionView, type QuestionFold } from './experimental/question-fold'
export { formatSpw } from './experimental/format-spw'
export { inspectForm, type FormBinding, type FormInspection } from './experimental/form-inspection'
export {
  produceNormalizedSourceProducts,
  SOURCE_NORMALIZE_PRODUCT,
  type NormalizationFocus,
  type ONFSpanEntry,
  type ONFSpanStatus,
  type SourceNormalizationData,
  type SourceOccurrence,
} from './source-normalization'
export type { DesugarRewriteSpan, DesugarRule } from './normalize'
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
} from './ir/file-facts'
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
} from './canonical/ast-affordances'
export {
  buildLexerDispatch,
  describeLexerDispatch,
  type LexDispatchEntry,
  type LexDispatchRule,
  type LexerDispatchTable,
} from './lexer/dispatch'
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
} from './canonical/uniform-container'
