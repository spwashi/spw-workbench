import { parse } from '../parser'

type Parsed = ReturnType<typeof parse>

/** Positions and horizontal trivia can change. A scope's raw spelling repeats
 * its children. Token values, placement, attachment order and roles must stay. */
function signature(parsed: Parsed): string | undefined {
  if (!parsed.success || !parsed.ast || parsed.dialectPreprocessed ||
      parsed.errors.length || !parsed.completeness.complete) return
  const tokens = parsed.tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
    .map(t => [t.type, t.kind, t.value])
  return JSON.stringify([tokens, parsed.ast], function (key, value) {
    if (key === 'span' || key === 'leftGap' || key === 'rightGap') return
    if (key === 'raw' && this.type === 'Scope') return
    return value
  })
}

/** Normalize horizontal spacing inside pairs and around commas. Preserve
 * newlines, comments, literal contents and the adjacency of operator marks.
 * A host can also submit its own proposed layout for the same check. */
export function formatSpw(source: string, proposal?: string): string {
  const parsed = parse(source, { eventPolicy: 'none' })
  const before = signature(parsed)
  if (!before) return source
  if (proposal === undefined) {
    const tokens = parsed.tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
    const pieces: string[] = []
    let cursor = 0
    for (const [i, token] of tokens.entries()) {
      const prev = tokens[i - 1]
      const start = token.span.start.offset
      let gap = source.slice(cursor, start)
      if (prev && /^[ \t]*$/.test(gap) && prev.type !== 'COMMENT' && token.type !== 'COMMENT') {
        if (prev.type === 'CONTAINER_OPEN' || prev.type === 'CAPSULE_OPEN' ||
            token.type === 'CONTAINER_CLOSE' || token.type === 'CAPSULE_CLOSE' || token.type === 'COMMA') gap = ''
        else if (prev.type === 'COMMA') gap = ' '
        else if (gap) gap = ' '
      }
      cursor = token.span.end.offset
      pieces.push(gap, source.slice(start, cursor))
    }
    proposal = pieces.join('') + source.slice(cursor)
  }
  if (proposal === source) return source
  const after = parse(proposal, { eventPolicy: 'none' })
  return signature(after) === before ? proposal : source
}
