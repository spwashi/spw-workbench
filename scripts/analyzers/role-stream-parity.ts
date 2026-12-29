/** Run from the repository root with node --import tsx scripts/analyzers/role-stream-parity.ts. */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { lex, parse } from '@spwashi/spw-seed'
import { roleTokens, SEMANTIC_TOKENS_LEGEND } from '../../packages/spw-lsp/src/handlers/semantic-tokens'

// The tracked corpus excludes nested worktrees, local releases and dependency trees.
const paths = execFileSync('git', ['ls-files', '-z', '*.spw'], { encoding: 'utf8' }).split('\0').filter(Boolean)
let failures = 0
let mismatches = 0
for (const path of paths) {
  const text = readFileSync(path, 'utf8')
  const starts = [0]
  for (const match of text.matchAll(/\n/g)) starts.push(match.index! + 1)
  const { tokens } = lex(text, { eventPolicy: 'none', planStream: path.endsWith('/wip.spw') })
  let cursor = 0
  const roles = roleTokens(text, path)
  const parsed = parse(text, { path, eventPolicy: 'diagnostics' })
  if (!isDeepStrictEqual(roles, roleTokens(text, path, undefined, parsed))) {
    if (++mismatches <= 20) console.error(`${path}: indexed roles differ from standalone reader`)
  }
  for (const role of roles) {
    const kind = SEMANTIC_TOKENS_LEGEND.tokenTypes[role.type]
    // Revision overlays may deliberately split strings and comments.
    if (kind === 'commitRef' || kind === 'hashlike') continue
    const start = starts[role.line] + role.char
    const end = start + role.length
    while (cursor < tokens.length && tokens[cursor].span.end.offset <= start) cursor++
    for (let i = cursor; i < tokens.length && tokens[i].span.start.offset < end; i++) {
      const { type } = tokens[i]
      if (type === 'STRING' || type === 'PHRASE') {
        if (kind === 'string' || (kind === 'variable' && text[start] === '~')) continue
      } else if (type === 'COMMENT') {
        if (kind === 'comment') continue
      } else if (type !== 'TEXT') continue
      if (++failures <= 20) console.error(`${path}:${role.line + 1}:${role.char + 1} ${kind} overlaps ${type}`)
    }
  }
}
console.log(`role-stream-parity: ${failures} unexpected overlaps, ${mismatches} indexed mismatches in ${paths.length} files`)
if (failures || mismatches || !paths.length) process.exitCode = 1
