/**
 * Plan outline — the facts a plan file keeps, as children of the frames that
 * keep them.
 *
 * The generic outline (outline.ts) lists a plan's section frames and any row
 * that opens with a sigil it knows, so planned `~[name]` commits appear and
 * landed `.[name](id)` commits, `^["cache"]` keys and `^["done"]` entries do
 * not. In a plan file this pass replaces the children of those three frames
 * with every row they hold, read by the same readers the rest of the tooling
 * uses: seed's commit-line reader for commits (the land action and the plan
 * index read it too), one line shape for `~#key: value` marks.
 *
 * Every editor that asks textDocument/documentSymbol receives this with no
 * client code; a non-plan file's outline is untouched.
 */

import { readCommitLines } from '@spwashi/spw-seed'
import { SK, type LspDocumentSymbol, type LspRange } from '../types'
import { isPlanStreamFile } from './commit-ref-forms'

/** A detail is one glance long. */
const MAX_DETAIL = 48

/** `~#name: value` and `~#name(arg): value`, the mark rows of ^cache and ^done. */
const MARK_ROW = /^\s*~#([A-Za-z_][\w-]*)(?:\(([^)]*)\))?\s*:\s*(.*?)\s*$/

/** The frames whose rows this pass lists, by the name the outline gives them. */
const FACT_FRAMES = new Set(['^commits', '^cache', '^done'])

function clip(value: string): string {
  const bare = /^(["'`]).*\1$/s.test(value) ? value.slice(1, -1) : value
  return bare.length > MAX_DETAIL ? `${bare.slice(0, MAX_DETAIL - 1).trimEnd()}…` : bare
}

function rowRange(lines: readonly string[], line: number): LspRange {
  return { start: { line, character: 0 }, end: { line, character: lines[line]?.length ?? 0 } }
}

/** The commit rows of a ^["commits"] frame, planned and landed, in file order. */
function commitRows(text: string, lines: readonly string[], frame: LspDocumentSymbol): LspDocumentSymbol[] {
  let ordinal = 0
  return readCommitLines(text)
    .filter((row) => row.inCommitsBlock && row.line > frame.range.start.line && row.line <= frame.range.end.line)
    .map((row) => {
      ordinal += 1
      const landed = row.state === 'landed'
      return {
        name: `${landed ? '.' : '~'}[${row.label}]`,
        detail: landed ? `${ordinal} · landed ${row.id}` : `${ordinal} · planned`,
        kind: landed ? SK.Event : SK.Variable,
        range: rowRange(lines, row.line),
        selectionRange: rowRange(lines, row.line),
      }
    })
}

/** The `~#` mark rows of a ^["cache"] or ^["done"] frame. */
function markRows(lines: readonly string[], frame: LspDocumentSymbol): LspDocumentSymbol[] {
  const rows: LspDocumentSymbol[] = []
  for (let line = frame.range.start.line + 1; line <= frame.range.end.line; line += 1) {
    const match = MARK_ROW.exec(lines[line] ?? '')
    if (!match) continue
    const [, mark, argument, value] = match
    rows.push({
      name: argument === undefined ? `~#${mark}` : `~#${mark}(${argument})`,
      detail: clip(value ?? ''),
      kind: SK.Property,
      range: rowRange(lines, line),
      selectionRange: rowRange(lines, line),
    })
  }
  return rows
}

/**
 * The outline of a plan file with its fact frames filled in. Returns the
 * symbols unchanged for any file that is not a plan.
 */
export function withPlanFacts(
  symbols: LspDocumentSymbol[],
  text: string,
  filePath: string | null | undefined,
): LspDocumentSymbol[] {
  if (!isPlanStreamFile(filePath)) return symbols
  const lines = text.split('\n')
  for (const frame of symbols) {
    if (!FACT_FRAMES.has(frame.name)) continue
    const rows = frame.name === '^commits' ? commitRows(text, lines, frame) : markRows(lines, frame)
    if (rows.length > 0) frame.children = rows
    else delete frame.children
  }
  return symbols
}
