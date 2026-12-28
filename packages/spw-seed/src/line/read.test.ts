import { describe, expect, it } from 'vitest'
import { LINE_FIXTURES } from './fixtures'
import { readAt, readLine, readLineGroups } from './read'

describe('readLine', () => {
  for (const fixture of LINE_FIXTURES) {
    it(`${JSON.stringify(fixture.line)}: ${fixture.note}`, () => {
      const reading = readLine(fixture.line)
      if (fixture.word !== undefined) expect(reading.word.text).toBe(fixture.word)
      if (fixture.order) expect(reading.order).toEqual(fixture.order)
      if (fixture.lead) expect(reading.lead).toEqual(fixture.lead)
      if (fixture.charge) expect(reading.charge).toEqual(fixture.charge)
      if (fixture.rest !== undefined) expect(reading.rest).toBe(fixture.rest)
      if (fixture.whole !== undefined) expect(reading.whole).toBe(fixture.whole)
      if (fixture.separator !== undefined) expect(reading.separator).toBe(fixture.separator)
      if (fixture.parts) expect(reading.parts.map(part => part.text)).toEqual(fixture.parts)
      for (const [key, text] of Object.entries(fixture.slots ?? {})) {
        expect(reading.slots[key as keyof typeof reading.slots]?.text).toBe(text)
      }
      if (fixture.join) {
        expect(reading.compound?.bond).toBe(fixture.join.bond)
        expect(reading.compound?.spaced).toBe(fixture.join.spaced)
        expect(reading.compound?.right.word.text).toBe(fixture.join.right)
      }
    })
  }

  it('groups joins to the left: (ecestudent@ece.120)~(?[…])', () => {
    const reading = readLine('ecestudent@ece.120~?[transistors work.how]')
    const left = reading.compound?.left
    expect(left?.compound?.bond).toBe('perspective')
    expect(left?.compound?.left.word.text).toBe('ecestudent')
    expect(left?.compound?.right.word.text).toBe('ece.120')
    expect(reading.compound?.right.slots.mode?.text).toBe('transistors work.how')
  })

  it('reads nested parts as lines of their own', () => {
    const reading = readLine('home{a{b}, c[d]}')
    expect(reading.parts[0]?.reading.slots.body?.text).toBe('b')
    expect(reading.parts[1]?.reading.slots.mode?.text).toBe('d')
  })

  it('reads at a path: a join side, then a part', () => {
    expect(readAt('a@b{x, y}', ['b', 1])?.word.text).toBe('y')
    expect(readAt('a@b', ['c' as 'a'])).toBeNull()
    expect(readAt('home{a}', [3])).toBeNull()
  })

  it('keeps offsets into the source for every slot', () => {
    const line = 'beans<food>(kitchen)[mode]{stew}'
    const reading = readLine(line)
    for (const span of Object.values(reading.slots)) {
      expect(line.slice(span!.innerStart, span!.innerEnd)).toBe(span!.text)
    }
    expect(line.slice(reading.word.start, reading.word.end)).toBe('beans')
  })

  it('never classifies a top-level comma between paired shells as word.text', () => {
    const paired = '<({[a]})>,{[(<&>)]}'
    const reading = readLine(paired)
    expect(reading.word.text).toBe('')
    expect(reading.whole).toBe(false)
    expect(reading.restStart).toBe(9)
    expect(reading.rest).toBe(',{[(<&>)]}')
  })

  it('reports chamber_crawl suffix at the second group instead of splitting at & inside ~> group', () => {
    const crawl = '{ #>seal ~ ^tray }.{ ~loom ~> .field & ^vessel }.{ @reticle & *rack & !cabinet }<field>'
    const reading = readLine(crawl)
    expect(reading.compound).toBeUndefined()
    expect(reading.whole).toBe(false)
    expect(reading.restStart).toBe(18)
    expect(reading.rest).toBe('.{ ~loom ~> .field & ^vessel }.{ @reticle & *rack & !cabinet }<field>')
  })
})

describe('readLineGroups', () => {
  it('consumes all three dot-joined chamber_crawl groups and trailing <field> with zero unread suffix', () => {
    const crawl = '{ #>seal ~ ^tray }.{ ~loom ~> .field & ^vessel }.{ @reticle & *rack & !cabinet }<field>'
    const reading = readLineGroups(crawl)
    expect(reading.whole).toBe(true)
    expect(reading.rest).toBe('')
    expect(reading.joins).toEqual([
      { mark: '.', start: 18, end: 19 },
      { mark: '.', start: 48, end: 49 },
    ])
    expect(reading.groups.map(g => [g.start, g.end, g.text])).toEqual([
      [0, 18, '{ #>seal ~ ^tray }'],
      [19, 48, '{ ~loom ~> .field & ^vessel }'],
      [49, 87, '{ @reticle & *rack & !cabinet }<field>'],
    ])
    expect(reading.groups[2]!.reading.slots.concept?.text).toBe('field')
    expect(reading.groups.every(g => g.reading.whole)).toBe(true)
  })

  it('consumes paired_turn comma-joined peers with exact UTF-16 spans (ASCII and non-BMP)', () => {
    const ascii = '<({[a]})>,{[(<&>)]}'
    const r1 = readLineGroups(ascii)
    expect(r1.whole).toBe(true)
    expect(r1.joins).toEqual([{ mark: ',', start: 9, end: 10 }])
    expect(r1.groups.map(g => [g.start, g.end])).toEqual([[0, 9], [10, 19]])

    const nonBmp = '<({[🌾]})>,{[(<&>)]}'
    const r2 = readLineGroups(nonBmp)
    expect(r2.whole).toBe(true)
    expect(r2.joins).toEqual([{ mark: ',', start: 10, end: 11 }])
    expect(r2.groups.map(g => [g.start, g.end])).toEqual([[0, 10], [11, 20]])
    expect(nonBmp.slice(r2.joins[0]!.start, r2.joins[0]!.end)).toBe(',')
  })

  it('reports explicit unread suffixes on unclosed groups', () => {
    const src = 'outer{open'
    const reading = readLineGroups(src)
    expect(reading.whole).toBe(false)
    expect(reading.restStart).toBe(5)
    expect(reading.rest).toBe('{open')
  })

  it('keeps dots inside identifiers and ranges from splitting groups', () => {
    const src = 'pantry{rice.oats}, pantry{a..b}'
    const reading = readLineGroups(src)
    expect(reading.whole).toBe(true)
    expect(reading.joins).toEqual([{ mark: ',', start: 17, end: 18 }])
    expect(reading.groups).toHaveLength(2)
  })
})
