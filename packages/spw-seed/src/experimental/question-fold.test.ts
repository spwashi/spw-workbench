import { describe, expect, it } from 'vitest'
import { applyQuestionFold, previewQuestionFold } from './question-fold'

const line = '?{remember{remember{rain}}}'
const folded = '?{remember{?{remember{rain}}}}'

describe('question fold', () => {
  it.each([19, 25])('preserves the selection ending at %i and names both bindings', end => {
    const plan = previewQuestionFold(line, { source: line, start: 11, end })
    expect(plan.status).toBe('ready')
    if (plan.status !== 'ready') throw Error(plan.status)
    expect(plan.before).toEqual({
      source: line, selection: { start: 11, end }, expression: { start: 11, end: 25 }, question: 0,
    })
    expect(applyQuestionFold(line, plan)).toEqual({
      source: folded, selection: { start: 13, end: end + 2 }, expression: { start: 13, end: 27 }, question: 11,
    })
    expect(applyQuestionFold(folded, plan, 'undo')).toEqual(plan.before)
    expect(applyQuestionFold(line + ' ', plan)).toBeNull()
    expect(applyQuestionFold(folded + ' ', plan, 'undo')).toBeNull()
  })

  it('requires a choice on repeated lines and refuses a choice from another revision', () => {
    const prefix = '"🫙"\r\n' + line + '\r\n'
    const source = prefix + line
    const found = previewQuestionFold(source, 'remember')
    if (found.status !== 'ambiguous') throw Error(found.status)
    expect(found.choices.map(c => c.start)).toEqual([8, 17, 37, 46])
    const choice = found.choices[3]!
    expect(previewQuestionFold(source + ' ', choice).status).toBe('stale')
    expect(previewQuestionFold(source, choice)).toMatchObject({
      status: 'ready', after: { source: prefix + folded, selection: { start: 48, end: 56 } },
    })
  })

  it('leaves comments and line endings outside the wrapper', () => {
    const source = 'remember{rain}  // keep\r\nnext'
    expect(previewQuestionFold(source, 'remember{rain}')).toMatchObject({
      status: 'ready', before: { question: null }, after: { source: '?{remember{rain}}  // keep\r\nnext' },
    })
  })

  it('rejects partial words, prose fallback, prepared coordinates and quoted lookalikes', () => {
    expect(previewQuestionFold(line, { source: line, start: 11, end: 15 }).status).toBe('no-match')
    expect(previewQuestionFold('outer{open', 'open').status).toBe('incomplete')
    expect(previewQuestionFold('#:dialect Spw.l\r\npantry{\r\n rice,   oats\r\n}', 'rice').status).toBe('unmapped')
    expect(previewQuestionFold('"remember{rain}"', 'remember').status).toBe('no-match')
  })
})
