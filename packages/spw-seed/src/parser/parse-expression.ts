import type {
  ParseEvent,
  ExpressionNode,
  ParserOptions,
  SeedExpressionNode,
  SequenceNode,
  Token,
} from '../types'
import type { ParseOutput } from './output'
import { DEFAULT_OPTIONS, retainsParseEvent } from '../types'
import { classifyTokenGaps, resolveLexProfile, tokenize } from '../lexer'
import { type ParseStop, type TokenStream, createTokenStream, current, describeStop, readStop, skipWhitespace } from '../combinators'
import { closesOwed, describeHoles, foundAt, holesByPlace, openHoleWarnings, readOpenHoles, sequenceNode, type OpenHoleRead } from '../grammar'
import { proseNode } from '../grammar/prose'
import { buildParseCompletenessReceipt } from './completeness'
import { filterStreamTokens, prepareDialectInput, trailingTokensDiagnostic } from './pipeline-helpers'

function standaloneNode(sequence: SequenceNode): ExpressionNode | SequenceNode {
  if (sequence.expressions.length === 1 && sequence.separators?.length === 0) {
    return sequence.expressions[0]!
  }
  return sequence
}

/** A hole read of the whole expression from its start, when a bracket has no close of its own. */
function readExpressionHoles(stream: TokenStream, stall: Token): (OpenHoleRead & { stop: ParseStop }) | undefined {
  const stop = readStop(stream, stall)
  if (!stop.unclosed) return undefined
  const opened = readOpenHoles(stream, stop, 0, 0)
  return opened ? { ...opened, stop } : undefined
}

/**
 * Parse only an expression (not full seed)
 */
export function parseExpression(
  input: string,
  options: Partial<ParserOptions> = {}
): ParseOutput<SeedExpressionNode> {
  const startTime = performance.now()
  const opts: ParserOptions = { ...DEFAULT_OPTIONS, ...options }
  const events: ParseEvent[] = []
  const errors: ParseEvent[] = []
  const warnings: ParseEvent[] = []
  let generatedEvents = 0

  const observeEvent = (event: ParseEvent): void => {
    generatedEvents++
    if (event.type === 'error') errors.push(event)
    if (event.type === 'warning') warnings.push(event)
    if (retainsParseEvent(opts.eventPolicy, event)) events.push(event)
  }

  const {
    preparedSource: preparedInput,
    dialect,
    dialectSource,
    dialectPreprocessed,
  } = prepareDialectInput(input, opts, options.contextMode !== undefined)

  const lexProfile = resolveLexProfile(opts.lexProfile)
  const lexGen = tokenize(preparedInput, 0, { profile: lexProfile, eventPolicy: opts.eventPolicy })
  let lexStep = lexGen.next()
  while (!lexStep.done) {
    observeEvent(lexStep.value)
    lexStep = lexGen.next()
  }
  const tokens = lexStep.value
  const gaps = classifyTokenGaps(preparedInput, tokens)

  const filteredTokens = filterStreamTokens(tokens, opts)

  const stream = createTokenStream(filteredTokens, opts.contextMode, opts.eventPolicy === 'trace')
  const parseGen = sequenceNode(stream, 0)
  let parseStep = parseGen.next()

  while (!parseStep.done) {
    observeEvent(parseStep.value)
    parseStep = parseGen.next()
  }

  const structured = parseStep.value
  skipWhitespace(stream)
  const structuredStall = current(stream)
  const hasStructuredPrefix = structured.success && structured.consumed > 0
  let ast: SeedExpressionNode | undefined = hasStructuredPrefix
    ? standaloneNode(structured.value!)
    : undefined
  let success = hasStructuredPrefix && structuredStall.type === 'EOF'
  let proseFallback = false
  let error = structured.error

  // Brackets with no close of their own: read the structure with the owed
  // closes supplied and report each open spot as a hole. The expression is still
  // not whole, so success stays false; the tree and the holes say what is there.
  const opened = success ? undefined : readExpressionHoles(stream, structuredStall)
  if (opened) {
    ast = standaloneNode(opened.result.value!)
    stream.stop = opened.stop
    stream.holes = opened.holes
    const [first] = holesByPlace(opened.holes)
    error = {
      message: describeHoles(first!, 'Structured expression parse'),
      expected: [closesOwed(first!)],
      found: foundAt(first!.at(-1)!),
      recoverable: true,
    }
    for (const warning of openHoleWarnings(opened.holes, opened.stop, 'parseExpression', 'Structured expression parse', 0)) {
      observeEvent(warning)
    }
  } else if (hasStructuredPrefix && !success) {
    const diag = trailingTokensDiagnostic(stream, structuredStall, 'parseExpression')
    error = diag.error
    observeEvent(diag.event)
  } else if (!hasStructuredPrefix) {
    proseFallback = true
    const stop = readStop(stream, structuredStall)
    stream.stop = stop
    const message = structuredStall.type === 'EOF' && !stop.unclosed
      ? 'Structured expression parse consumed nothing; surface degraded to prose.'
      : describeStop(stop, 'Structured expression parse')
    observeEvent({
      type: 'warning',
      rule: 'parseExpression',
      position: stop.position,
      data: {
        message,
        code: 'prose-degradation',
        found: stop.found,
        stop,
      },
      timestamp: performance.now(),
      depth: 0,
    })

    stream.position = 0
    const proseGen = proseNode(stream, 0)
    let proseStep = proseGen.next()
    while (!proseStep.done) {
      observeEvent(proseStep.value)
      proseStep = proseGen.next()
    }
    if (proseStep.value.success) ast = proseStep.value.value
    skipWhitespace(stream)
    success = false
    error = structured.error ?? {
      message: 'Expected a structured expression; input degraded to prose.',
      expected: ['Expression'],
      found: structuredStall.type,
      recoverable: false,
    }
  }

  const completeness = buildParseCompletenessReceipt({
    source: preparedInput,
    tokens,
    expectedRootKind: 'Expression',
    actualRoot: ast,
    remainingToken: current(stream),
    proseFallback,
    stop: stream.stop,
    holes: stream.holes,
  })
  const duration = performance.now() - startTime

  return {
    success,
    completeness,
    ast,
    tokens,
    gaps,
    events,
    eventPolicy: opts.eventPolicy,
    eventCounts: { generated: generatedEvents, retained: events.length },
    errors,
    warnings,
    error,
    duration,
    lexProfile: lexProfile.id,
    dialect,
    dialectSource,
    dialectPreprocessed,
  }
}
