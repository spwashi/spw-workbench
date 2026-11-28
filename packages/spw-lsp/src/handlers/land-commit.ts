/**
 * Land a planned commit from its line: a code action on `~[label]: "…"` in a
 * plan's commits block that rewrites it as `.[label](id): "subject as
 * committed"`, offering HEAD and the recent commits whose message names the
 * label. The text edit is seed's (experimental/commit-lines.ts); git is asked
 * here only for candidates. In a jj workspace with no .git there are no
 * candidates, since nothing here runs jj.
 *
 * Typing reaches the same rewrite: after `~[label](` on a planned line, the
 * completion offers the same candidates, each replacing the whole line with
 * what the action would write.
 */

import { execFile } from 'node:child_process'
import { inCommitsBlockAt, landedLineText, readCommitLines } from '@spwashi/spw-seed'
import { CK, type LspCodeAction, type LspCompletionItem, type LspPosition, type LspRange } from '../types'
import { isPlanStreamFile } from './commit-ref-forms'

/** How many commits naming the label are offered besides HEAD. */
const NAMED_LIMIT = 4
const GIT_TIMEOUT_MS = 2000
/** The id length plan files write. */
const SHORT = 8
/** A title or detail stays one glance long. */
const SUBJECT_GLANCE = 60
/** `~[label](` and any id typed so far, ending at the cursor. */
const LANDING_PREFIX = /^(\s*)~\[([A-Za-z0-9_]+)\]\(([0-9a-z]*)$/

export interface LandCandidate {
  id: string
  subject: string
  /** Why it is offered. */
  why: 'head' | 'names the label'
}

function git(args: string[], cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: GIT_TIMEOUT_MS, encoding: 'utf8' }, (error, stdout) => resolve(error ? null : stdout))
  })
}

function glance(subject: string): string {
  return subject.length > SUBJECT_GLANCE ? `${subject.slice(0, SUBJECT_GLANCE - 3)}…` : subject
}

/** HEAD, then recent commits whose message names the label, each once. */
export async function landCandidates(root: string, label: string): Promise<LandCandidate[]> {
  const read = (out: string | null) =>
    (out ?? '').split('\n').filter(Boolean).map((line) => {
      const [id, subject] = line.split('\x1f')
      return { id: id!.slice(0, SHORT), subject: subject ?? '' }
    })
  const head = read(await git(['log', '-1', '--format=%H%x1f%s'], root))
  const named = read(await git(['log', `-${NAMED_LIMIT + 1}`, '--format=%H%x1f%s', '--fixed-strings', `--grep=${label}`], root))
  const out: LandCandidate[] = head.map((c) => ({ ...c, why: 'head' as const }))
  for (const c of named) if (!out.some((known) => known.id === c.id) && out.length <= NAMED_LIMIT) out.push({ ...c, why: 'names the label' })
  return out
}

/** Land actions for the planned commit lines a range touches. */
export async function landCommitActions(uri: string, text: string, filePath: string | null | undefined, range: LspRange, root: string | undefined): Promise<LspCodeAction[]> {
  if (!root || !isPlanStreamFile(filePath)) return []
  const planned = readCommitLines(text).filter((c) => c.state === 'planned' && c.inCommitsBlock && c.line >= range.start.line && c.line <= range.end.line)
  const lines = text.split('\n')
  const actions: LspCodeAction[] = []
  for (const line of planned) {
    for (const candidate of await landCandidates(root, line.label)) {
      const subject = glance(candidate.subject)
      actions.push({
        title: `Land ${line.label} as ${candidate.id}${candidate.why === 'head' ? ' (HEAD)' : ''}: ${subject}`,
        kind: 'refactor.rewrite',
        edit: {
          changes: {
            [uri]: [{
              range: { start: { line: line.line, character: 0 }, end: { line: line.line, character: lines[line.line]!.length } },
              newText: landedLineText(line, candidate.id, candidate.subject),
            }],
          },
        },
      })
    }
  }
  return actions
}

export interface LandCompletionRequest {
  text: string
  filePath: string | null | undefined
  position: LspPosition
  root: string | undefined
}

/**
 * Completion after `~[label](` on a line in a plan's commits block: one item
 * per land candidate, each rewriting the line as landed. Null when the cursor
 * is anywhere else, so other completions run.
 */
export async function landCommitCompletion(request: LandCompletionRequest): Promise<LspCompletionItem[] | null> {
  const { text, filePath, position, root } = request
  if (!root || !isPlanStreamFile(filePath)) return null
  const line = text.split('\n')[position.line] ?? ''
  const typed = line.slice(0, position.character)
  const match = LANDING_PREFIX.exec(typed)
  if (!match || !inCommitsBlockAt(text, position.line)) return null
  const [, indent = '', label = ''] = match
  const range: LspRange = { start: { line: position.line, character: 0 }, end: { line: position.line, character: line.length } }
  const candidates = await landCandidates(root, label)
  return candidates.map((candidate, rank) => ({
    label: candidate.id,
    kind: CK.Reference,
    detail: `${candidate.why === 'head' ? 'HEAD' : 'names the label'} · ${glance(candidate.subject)}`,
    // The client filters on the text from the range start to the cursor, which is the whole typed prefix.
    filterText: `${typed}${candidate.id}`,
    sortText: String(rank).padStart(2, '0'),
    textEdit: { range, newText: landedLineText({ indent, label }, candidate.id, candidate.subject) },
  }))
}
