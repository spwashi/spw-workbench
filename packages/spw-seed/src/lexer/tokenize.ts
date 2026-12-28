import type { Token, ParseEvent, LexOptions } from '../types'
import {
  createLexerState,
  getPosition,
  advance,
  isAtEnd,
  tokenEvent,
  errorEvent,
} from './state'
import {
  type TokenMatcher,
  matchWhitespace,
  matchLineComment,
  matchHashLineProse,
  matchComparison,
  matchContainer,
  matchModifier,
  matchBoolean,
  matchAnnotation,
  matchApposition,
  matchParticle,
  createStringMatcher,
  matchNumber,
  matchHttpUrl,
  matchIdentifier,
  matchDot,
  matchColon,
  matchComma,
  createOperatorMatcher,
  createConnectorMatcher,
  matchSpread,
  matchArrow,
  matchPhrase,
} from './matchers'
import { buildConnectorMap, buildOperatorMap, resolveLexProfile } from './profiles'
import { entryLineEnd, figureEnd, readEntryMarker } from './stream-entry'
import { readCommitRef } from './commit-ref'
import { stampTokenGapEdges } from './gaps'

/**
 * Tokenize input, yielding ParseEvents for each token and returning all tokens.
 */
export function* tokenize(
  input: string,
  depth: number = 0,
  options: LexOptions = {}
): Generator<ParseEvent, Token[], void> {
  const state = createLexerState(input)
  const tokens: Token[] = []
  const lexProfile = resolveLexProfile(options.profile)
  state.nrangeDelimiters = Boolean(lexProfile.nrangeDelimiters)
  const operatorMatcher = createOperatorMatcher(buildOperatorMap(lexProfile))
  const connectorMatcher = createConnectorMatcher(buildConnectorMap(lexProfile))
  const stringMatcher = createStringMatcher(lexProfile.stringQuotes)

  const trace = (options.eventPolicy ?? 'trace') === 'trace'
  state.trace = trace
  const matchers: TokenMatcher[] = [
    matchWhitespace,
    matchLineComment,
    // Before operator `#`: narrative titles `# Title - subtitle`
    matchHashLineProse,
    matchSpread,
    connectorMatcher,
    matchComparison,
    matchArrow,
    matchParticle,
    operatorMatcher,
    matchContainer,
    matchModifier,
    matchBoolean,
    // Both open with `~#`; the apposition form must claim `~#(` and `~#name(`
    // before the annotation matcher takes the name and stops.
    matchApposition,
    matchAnnotation,
    stringMatcher,
    matchNumber,
    matchPhrase,
    matchHttpUrl,
    matchIdentifier,
    matchDot,
    matchColon,
    matchComma,
  ]

  yield {
    type: 'enter',
    rule: 'tokenize',
    position: getPosition(state),
    data: { input: input.slice(0, 50) + (input.length > 50 ? '...' : '') },
    timestamp: trace ? performance.now() : 0,
    depth,
  }

  function* push(token: Token, rule: string): Generator<ParseEvent, void, void> {
    tokens.push(token)
    if (trace) yield tokenEvent(rule, token, depth)
  }

  /** A final # in an open stage is an act. Preserve "# title" and "-> # note". */
  function hashStage(): boolean {
    let i = tokens.length - 1
    while (i >= 0 && tokens[i]?.type === 'OPERATOR') i--
    while (i >= 0 && tokens[i]?.type === 'WHITESPACE') i--
    const previous = tokens[i]
    if (previous?.type !== 'CONNECTOR' || previous.value !== '->' || previous.span.end.line !== state.line) return false
    let end = state.offset + 1
    while (input[end] === ' ' || input[end] === '\t') end++
    return input.startsWith('->', end) || input[end] === '|' || end === input.length ||
      input[end] === '\n' || input[end] === '\r'
  }

  /** One token by the ordinary rules: a commit ref in plan files, then the matchers in order. */
  function* lexOne(): Generator<ParseEvent, void, void> {
    const commitRef = options.planStream ? readCommitRef(state, options.commitRefForms) : null
    if (commitRef) {
      yield* push(commitRef, 'commitRef')
      return
    }

    for (const matcher of matchers) {
      if (matcher === matchHashLineProse && input[state.offset] === '#' && hashStage()) continue
      const gen = matcher(state, depth + 1)
      let result = gen.next()

      while (!result.done) {
        yield result.value
        result = gen.next()
      }

      if (result.value !== null) {
        tokens.push(result.value)
        return
      }
    }

    if (isAtEnd(state)) return
    const pos = getPosition(state)
    const codePoint = state.input.codePointAt(state.offset) ?? 0
    const width = codePoint > 0xffff ? 2 : 1
    const char = state.input.slice(state.offset, state.offset + width)

    if (lexProfile.unknownAsText) {
      advance(state, width)
      yield* push({ type: 'TEXT', value: char, span: { start: pos, end: getPosition(state) } } as Token<'TEXT'>, 'text')
    } else {
      yield errorEvent('tokenize', pos, {
        message: `Unexpected character: ${char}`,
        found: char,
        recoverable: true,
      }, depth)

      advance(state, width)
    }
  }

  /** An entry's body to the end of its line: prose as TEXT, each figure lexed by the ordinary rules. */
  function* lexEntryBody(): Generator<ParseEvent, void, void> {
    const lineEnd = entryLineEnd(state.input, state.offset)
    const bodyStart = state.offset
    let text = getPosition(state)
    const flushText = function* (): Generator<ParseEvent, void, void> {
      if (state.offset === text.offset) return
      const value = state.input.slice(text.offset, state.offset)
      yield* push({ type: 'TEXT', value, span: { start: text, end: getPosition(state) } } as Token<'TEXT'>, 'streamEntry')
    }

    while (state.offset < lineEnd) {
      const end = figureEnd(state.input, state.offset, bodyStart, lineEnd)
      if (end === null) {
        advance(state)
        continue
      }
      yield* flushText()
      while (state.offset < end) yield* lexOne()
      text = getPosition(state)
    }
    yield* flushText()
  }

  while (!isAtEnd(state)) {
    // A line-start >> entry owns its line in every dialect; commit refs stay a plan-file token.
    const marker = readEntryMarker(state, state.streamDepth ?? 0)
    if (marker) {
      yield* push(marker, 'streamEntry')
      yield* lexEntryBody()
      continue
    }
    yield* lexOne()
  }

  const eofToken: Token<'EOF'> = {
    type: 'EOF',
    value: '',
    span: { start: getPosition(state), end: getPosition(state) },
  }
  tokens.push(eofToken)
  stampTokenGapEdges(input, tokens)

  if (trace) yield tokenEvent('eof', eofToken, depth)

  yield {
    type: 'exit',
    rule: 'tokenize',
    position: getPosition(state),
    data: { success: true, consumed: state.offset, result: tokens },
    timestamp: trace ? performance.now() : 0,
    depth,
  }

  return tokens
}
