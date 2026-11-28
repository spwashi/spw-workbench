/**
 * Landing a planned commit from its line: candidates come from git (HEAD, then
 * commits whose message names the label), and the edit is the line written
 * landed, nothing else touched.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { landCandidates, landCommitActions, landCommitCompletion } from '../handlers/land-commit'

let repo = ''
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
const commit = (message: string) => {
  writeFileSync(path.join(repo, 'f.txt'), message)
  git('add', 'f.txt')
  git('-c', 'core.hooksPath=/dev/null', '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '--quiet', '--no-gpg-sign', '-m', message)
  return git('rev-parse', '--short=8', 'HEAD')
}

const PLAN = ['^["commits"]{', ' .[done](1234abcd): "old"', ' ~[parser_pass]: "^seed[x] — planned words"', '}', ''].join('\n')
const planPath = () => path.join(repo, '.agents', 'plans', 'demo', 'wip.spw')

beforeAll(() => {
  repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'spw-land-')))
  git('init', '--quiet')
  mkdirSync(path.dirname(planPath()), { recursive: true })
})
afterAll(() => rmSync(repo, { recursive: true, force: true }))

describe('landing a planned commit line', () => {
  it('offers HEAD first, then a commit whose message names the label, each once', async () => {
    const named = commit('^seed[x] — the parser pass\n\nlands parser_pass')
    const headId = commit('.[plans] — a later commit "with quotes"')
    const candidates = await landCandidates(repo, 'parser_pass')
    expect(candidates).toEqual([
      { id: headId, subject: '.[plans] — a later commit "with quotes"', why: 'head' },
      { id: named, subject: '^seed[x] — the parser pass', why: 'names the label' },
    ])
  })

  it('rewrites only the planned line, with the subject as committed and quotes escaped', async () => {
    const range = { start: { line: 2, character: 3 }, end: { line: 2, character: 3 } }
    const actions = await landCommitActions('file:///plan', PLAN, planPath(), range, repo)
    expect(actions).toHaveLength(2)
    const edit = actions[0]!.edit!.changes!['file:///plan']![0]!
    expect(edit.range).toEqual({ start: { line: 2, character: 0 }, end: { line: 2, character: PLAN.split('\n')[2]!.length } })
    expect(edit.newText).toMatch(/^ \.\[parser_pass\]\([0-9a-f]{8}\): "\.\[plans\] — a later commit \\"with quotes\\""$/)
    expect(actions[0]!.title).toMatch(/^Land parser_pass as [0-9a-f]{8} \(HEAD\): /)
  })

  it('offers nothing on a landed line, outside a plan file, or without a workspace', async () => {
    const onLanded = { start: { line: 1, character: 2 }, end: { line: 1, character: 2 } }
    expect(await landCommitActions('file:///plan', PLAN, planPath(), onLanded, repo)).toEqual([])
    const onPlanned = { start: { line: 2, character: 2 }, end: { line: 2, character: 2 } }
    expect(await landCommitActions('file:///x', PLAN, path.join(repo, 'notes.spw'), onPlanned, repo)).toEqual([])
    expect(await landCommitActions('file:///plan', PLAN, planPath(), onPlanned, undefined)).toEqual([])
  })

  it('completes after ~[label]( with the same candidates, each rewriting the whole line as landed', async () => {
    const text = ['^["commits"]{', ' ~[parser_pass](: "^seed[x] — planned words"', '}', ''].join('\n')
    const position = { line: 1, character: ' ~[parser_pass]('.length }
    const items = await landCommitCompletion({ text, filePath: planPath(), position, root: repo })
    expect(items).toHaveLength(2)
    const [head] = items!
    expect(head!.detail).toMatch(/^HEAD · /)
    expect(head!.filterText).toBe(` ~[parser_pass](${head!.label}`)
    expect(head!.textEdit!.range).toEqual({ start: { line: 1, character: 0 }, end: { line: 1, character: text.split('\n')[1]!.length } })
    expect(head!.textEdit!.newText).toBe(` .[parser_pass](${head!.label}): "${'.[plans] — a later commit \\"with quotes\\"'}"`)
  })

  it('stays out of the way outside a commits block, before the paren, or outside a plan', async () => {
    const outside = ['^["stream"]{', ' ~[parser_pass](', '}'].join('\n')
    const at = { line: 1, character: ' ~[parser_pass]('.length }
    expect(await landCommitCompletion({ text: outside, filePath: planPath(), position: at, root: repo })).toBeNull()
    const inside = ['^["commits"]{', ' ~[parser_pass]: "x"', '}'].join('\n')
    expect(await landCommitCompletion({ text: inside, filePath: planPath(), position: { line: 1, character: 15 }, root: repo })).toBeNull()
    expect(await landCommitCompletion({ text: inside.replace(']:', ']('), filePath: path.join(repo, 'notes.spw'), position: at, root: repo })).toBeNull()
  })
})
