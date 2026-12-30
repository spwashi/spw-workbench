import { describe, expect, it } from 'vitest'
import { buildExclusionMask, createSurfaceMaskCache } from './surface-mask'

describe('surface decoration boundaries', () => {
  function visible(text: string) {
    const mask = buildExclusionMask(text)
    return text.split('').filter((_, i) => !mask[i]).join('')
  }

  it('keeps particle marks out of the brace and action layers', () => {
    expect(visible('#>a ##>b #!c !probe[x] a<b>')).toBe('#a ##b #c !probe[x] a<b>')
  })

  it('keeps stream figures and resumes after prose quotes', () => {
    expect(visible('>>[2026-12-28] note — why? ![go] "oops\n!next')).toBe('>>![go]\n!next')
  })

  it('keeps arrows and numeric percentages intact while exposing measures and capsules', () => {
    expect(visible('55%..86% ~> %read <-> 3<ms> => x')).toBe('55..86  %read  3<ms>  x')
  })

  it('bounds contractions and masks escaped strings, phrases, URLs and comments', () => {
    expect(visible("Boof's !go\n'!hidden' !live")).toBe("Boof's !go\n !live")
    expect(visible('"a\\"!b" `a\n?b` https://example.org/!x !go;# ?hidden')).toBe('   !go;')
  })
})

describe('surface mask cache', () => {
  it('shares split views and invalidates on edits or reopening', () => {
    const masksFor = createSurfaceMaskCache()
    const doc = { version: 1 }
    const text = '🐚 \r\n~#name: =exp[x] # ~#hidden: =exp[y]'
    const first = masksFor(doc, text)
    expect(first.tildeHash).toEqual([[5, 7]])
    expect(first.expSlot).toEqual([[13, 4]])
    expect(first.compMask[text.indexOf('[')]).toBe(0)
    expect(masksFor(doc, text)).toBe(first)
    expect(masksFor({ version: 1 }, text)).not.toBe(first)

    doc.version++
    const edited = masksFor(doc, '"~#name: =exp[x]"')
    expect(edited.tildeHash).toEqual([])
    expect(edited.expSlot).toEqual([])
  })
})
