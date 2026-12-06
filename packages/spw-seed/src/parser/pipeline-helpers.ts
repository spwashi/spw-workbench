/**
 * Shared parser pipeline helpers used by `parse` (`products.ts`),
 * `parseExpression`, and `parseStream`.
 *
 * Centralizes dialect profile preparation, token-stream filtering, and
 * trailing-token EOF diagnostics so the three entry points cannot drift.
 */

import type { ErrorEventData, ParseEvent, ParserOptions, Token } from '../types'
import { getPosition, type TokenStream } from '../combinators'
import {
  applyDialectPreprocess,
  collectMachineLintWarnings,
  isDialectId,
  resolveSurfaceProfile,
  type DialectId,
} from '../dialect'

export interface PreparedDialectInput {
  preparedSource: string
  dialect?: string
  dialectSource?: string
  dialectPreprocessed: boolean
  planStream: boolean
}

/**
 * Resolve surface dialect/profile options and apply dialect preprocessing.
 * Mutates `opts.contextMode` and `opts.lexProfile` when not explicitly set by the caller.
 */
export function prepareDialectInput(
  input: string,
  opts: ParserOptions,
  explicitContextMode: boolean,
  onMachineLintWarning?: (event: ParseEvent) => void,
): PreparedDialectInput {
  let preparedSource = input
  let dialect: string | undefined
  let dialectSource: string | undefined
  let dialectPreprocessed = false
  let planStream = false

  if (opts.autoDialect !== false || opts.dialect || opts.path) {
    const explicit = opts.dialect && isDialectId(opts.dialect)
      ? (opts.dialect as DialectId)
      : undefined
    const stack = resolveSurfaceProfile(input, { dialect: explicit, path: opts.path })
    dialect = stack.dialect
    dialectSource = stack.dialectSource
    planStream = stack.metasyntax.planStream

    if (!opts.contextMode || !explicitContextMode) {
      opts.contextMode = stack.contextMode
    }
    if (!opts.lexProfile) {
      opts.lexProfile = stack.lex === 'prose' || stack.metasyntax.unknownAsText
        ? 'prose'
        : stack.lex
    }
    if (stack.metasyntax.newlineAsSpace) {
      const next = applyDialectPreprocess(input, stack.dialect, true)
      if (next !== input) {
        preparedSource = next
        dialectPreprocessed = true
      }
    }
    if (onMachineLintWarning && stack.metasyntax.machineLint) {
      for (const message of collectMachineLintWarnings(input)) {
        onMachineLintWarning({
          type: 'warning',
          rule: 'dialect.machine_lint',
          position: { offset: 0, line: 1, column: 1 },
          data: { message },
          timestamp: performance.now(),
          depth: 0,
        })
      }
    }
  }

  return {
    preparedSource,
    dialect,
    dialectSource,
    dialectPreprocessed,
    planStream,
  }
}

/** Drop whitespace and/or comments according to parser options. */
export function filterStreamTokens(tokens: readonly Token[], opts: Pick<ParserOptions, 'includeWhitespace' | 'includeComments'>): Token[] {
  if (opts.includeWhitespace && opts.includeComments) return [...tokens]
  return tokens.filter(token => {
    if (!opts.includeWhitespace && token.type === 'WHITESPACE') return false
    if (!opts.includeComments && token.type === 'COMMENT') return false
    return true
  })
}

/** Build a standardized error + ParseEvent when structured parsing leaves trailing tokens before EOF. */
export function trailingTokensDiagnostic(
  stream: TokenStream,
  found: Token,
  rule: string,
): { error: ErrorEventData; event: ParseEvent } {
  const error: ErrorEventData = {
    message: `Unexpected trailing tokens starting at ${found.type} (${JSON.stringify(found.value)})`,
    expected: ['EOF'],
    found: found.type,
    recoverable: false,
  }
  const event: ParseEvent = {
    type: 'error',
    rule,
    position: getPosition(stream),
    data: { ...error },
    timestamp: performance.now(),
    depth: 0,
  }
  return { error, event }
}
