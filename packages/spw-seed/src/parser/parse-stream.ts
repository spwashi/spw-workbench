import type { ParseEvent, SeedNode, ParserOptions } from '../types'
import type { ParseOutput } from './output'
import { DEFAULT_OPTIONS, retainsParseEvent } from '../types'
import { classifyTokenGaps, tokenize, resolveLexProfile } from '../lexer'
import { createTokenStream, current, skipWhitespace } from '../combinators'
import { seedNode } from '../grammar'
import { buildParseCompletenessReceipt } from './completeness'
import { filterStreamTokens, prepareDialectInput, trailingTokensDiagnostic } from './pipeline-helpers'

/**
 * Streaming parser - yields events as they occur
 */
export function* parseStream(
  input: string,
  options: Partial<ParserOptions> = {}
): Generator<ParseEvent, ParseOutput<SeedNode>, void> {
  const startTime = performance.now()
  const opts: ParserOptions = { ...DEFAULT_OPTIONS, ...options }
  const events: ParseEvent[] = []
  const errors: ParseEvent[] = []
  const warnings: ParseEvent[] = []
  let generatedEvents = 0

  const observeEvent = (event: ParseEvent): boolean => {
    generatedEvents++
    if (event.type === 'error') errors.push(event)
    if (event.type === 'warning') warnings.push(event)
    if (!retainsParseEvent(opts.eventPolicy, event)) return false
    events.push(event)
    return true
  }

  const lintWarnings: ParseEvent[] = []
  const {
    preparedSource,
    dialect,
    dialectSource,
    dialectPreprocessed,
    planStream,
  } = prepareDialectInput(input, opts, options.contextMode !== undefined, event => {
    lintWarnings.push(event)
  })
  for (const warning of lintWarnings) {
    if (observeEvent(warning)) yield warning
  }

  const lexProfile = resolveLexProfile(opts.lexProfile)
  const lexGen = tokenize(preparedSource, 0, { profile: lexProfile, planStream, eventPolicy: opts.eventPolicy })
  let lexStep = lexGen.next()

  while (!lexStep.done) {
    if (observeEvent(lexStep.value)) yield lexStep.value
    lexStep = lexGen.next()
  }

  const tokens = lexStep.value

  const filteredTokens = filterStreamTokens(tokens, opts)

  const stream = createTokenStream(filteredTokens, opts.contextMode, opts.eventPolicy === 'trace')
  const parseGen = seedNode(stream, 0)
  let parseStep = parseGen.next()

  while (!parseStep.done) {
    if (observeEvent(parseStep.value)) yield parseStep.value
    parseStep = parseGen.next()
  }

  const result = parseStep.value
  let success = result.success
  let outputError = result.success ? undefined : result.error
  if (success) {
    skipWhitespace(stream)
    if (current(stream).type !== 'EOF') {
      success = false
      const diag = trailingTokensDiagnostic(stream, current(stream), 'parse')
      outputError = diag.error
      if (observeEvent(diag.event)) yield diag.event
    }
  }

  const completeness = buildParseCompletenessReceipt({
    source: preparedSource,
    tokens,
    expectedRootKind: 'Seed',
    actualRoot: result.value,
    remainingToken: current(stream),
    proseFallback: result.value?.expression.type === 'Prose',
    stop: stream.stop,
    holes: stream.holes,
  })
  const duration = performance.now() - startTime

  return {
    success,
    completeness,
    ast: result.value,
    tokens,
    gaps: classifyTokenGaps(preparedSource, tokens),
    events,
    eventPolicy: opts.eventPolicy,
    eventCounts: { generated: generatedEvents, retained: events.length },
    errors,
    warnings,
    error: outputError,
    duration,
    lexProfile: lexProfile.id,
    dialect,
    dialectSource,
    dialectPreprocessed,
  }
}
