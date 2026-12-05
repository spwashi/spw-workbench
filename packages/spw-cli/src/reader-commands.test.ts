import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { compileParts, parse, spokenLine } from '@spwashi/spw-seed'
import { offsetAt } from './pairs'
import { runSpwCli } from './run'

const printed = async (...args: string[]): Promise<string> => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  await runSpwCli(['node', 'spw', ...args])
  const text = log.mock.calls.map((c) => String(c[0])).join('\n')
  log.mockRestore()
  return text
}

const file = (text: string): string => {
  const p = path.join(mkdtempSync(path.join(tmpdir(), 'spw-reader-')), 'a.spw')
  writeFileSync(p, text)
  return p
}

const SURFACE = '#>a\n^kept[thursday]{_thursday *kept_place{ ~warm[4] } yadsruht_}\n\n{_A x {_B y }_A z }_B\n( open\n'

describe('spw say', () => {
  afterEach(() => vi.restoreAllMocks())

  it('says one line as seed says it', async () => {
    expect(await printed('say', '--line', '~garden[care]{seed, water}')).toBe('potential garden, mode care, definition, list of 2: seed, water')
  })

  it('says a file a line at a time, skipping blank lines, as spokenLine says each', async () => {
    const out = (await printed('say', file(SURFACE))).split('\n').filter((l) => !l.startsWith('#'))
    const expected = SURFACE.split('\n').map((l, i) => [i + 1, l] as const).filter(([, l]) => l.trim()).map(([n, l]) => `${n}  ${spokenLine(l).text}`)
    expect(out).toEqual(expected)
  })

  it('gives clauses with spans as JSON', async () => {
    const json = JSON.parse(await printed('say', '--line', 'home{a}', '--json'))
    expect(json.data[0].said).toBe('home, definition, a')
    expect(json.data[0].clauses.map((c: { role: string }) => c.role)).toEqual(['word', 'slot', 'word'])
  })
})

describe('spw glyphs', () => {
  afterEach(() => vi.restoreAllMocks())

  it('lists a glyph read in two classes once per position, and counts each sense per class', async () => {
    const dot = (await printed('glyphs', '--glyph', '.')).split('\n')
    expect(dot).toEqual([
      '. act/before: token OPERATOR, heard named "ground", 0 clicks, diff whole',
      '. join/between: token IDENTIFIER~part, heard named "tight of 2", 0 clicks, diff whole',
    ])
    expect(await printed('glyphs', '--coverage')).toMatch(/vacuum\s+4\s+4\s+0\s+4/)
    const json = JSON.parse(await printed('glyphs', '--class', 'particle', '--json'))
    expect(json.data.percepts.map((p: { reading: { glyph: string } }) => p.reading.glyph)).toEqual(['#>', '#:', '#!', '~#'])
    expect(Object.keys(json.data.unclassified)).toEqual(['...'])
    await expect(runSpwCli(['node', 'spw', 'glyphs', '--class', 'ink'])).rejects.toThrow('--class must be one of')
  })
})

describe('spw pairs', () => {
  afterEach(() => vi.restoreAllMocks())

  it('lists labeled pairs, crossings and braces with no partner', async () => {
    const out = await printed('pairs', file(SURFACE))
    const json = JSON.parse(await printed('pairs', file(SURFACE), '--json'))
    expect(json.data.pairs.filter((p: { label?: string }) => p.label)).toHaveLength(3)
    expect(json.data.crossings).toHaveLength(1)
    expect(json.data.whole).toBe(false)
    expect(out).toContain('_thursday  mirrored')
    expect(out).toContain('_A (line 4) crosses _B (line 4)')
    expect(out).toContain('line 5  open (')
  })

  it('lists the pairs around a place, outermost first', async () => {
    const out = (await printed('pairs', file(SURFACE), '--at', '4:12')).split('\n')
    expect(out.map((l) => l.match(/_(\w+)/)?.[1])).toEqual(['A', 'B'])
  })

  it('reads a line:column as an offset, and refuses one outside the text', () => {
    expect(offsetAt('ab\ncd', '2:2')).toBe(4)
    expect(offsetAt('ab\ncd', '3:1')).toBeNull()
    expect(offsetAt('ab', 'x')).toBeNull()
  })
})

describe('spw hear', () => {
  afterEach(() => vi.restoreAllMocks())

  it('writes a WAV file under an ear line, and reports a word the line does not know', async () => {
    const out = path.join(mkdtempSync(path.join(tmpdir(), 'spw-hear-')), 'c.wav')
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const text = await printed('hear', '--line', '{_A x }_A', '--out', out, '--ear', '^ear{ =voice[modal] =wap[pillow] }')
    expect(text).toMatch(/2 clicks, 1 pairs, 0 without a partner, voice modal/)
    expect(String(error.mock.calls[0]?.[0])).toContain('wap: unknown_word')
    expect(readFileSync(out).subarray(0, 4).toString()).toBe('RIFF')
  })

  it('refuses to run without somewhere to write', async () => {
    await expect(runSpwCli(['node', 'spw', 'hear', '--line', '{ }'])).rejects.toThrow('--out')
  })

  it('supports --compare to render two ear lines and print side-by-side measures', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'spw-hear-cmp-'))
    const outA = path.join(dir, 'a.wav')
    const outB = path.join(dir, 'b.wav')
    const text = await printed(
      'hear',
      '--line',
      '[x] a{ b{ (y) } }',
      '--out',
      outA,
      '--out-b',
      outB,
      '--ear',
      '^ear{ =voice[modal] }',
      '--compare',
      '^ear{ =voice[wayfind] }',
      '--no-phrases',
    )
    expect(text).toContain('compare (modal vs wayfind)')
    expect(text).toContain('open centroid change (Hz)')
    expect(readFileSync(outA).subarray(0, 4).toString()).toBe('RIFF')
    expect(readFileSync(outB).subarray(0, 4).toString()).toBe('RIFF')
  })

  it('supports --walk to render caret crossing cues with addresses', async () => {
    const out = path.join(mkdtempSync(path.join(tmpdir(), 'spw-hear-walk-')), 'walk.wav')
    const text = await printed('hear', '--line', '[x] a{ b{ (y) } }', '--out', out, '--ear', '^ear{ =voice[wayfind] }', '--walk')
    expect(text).toContain('caret steps, voice wayfind')
    expect(text).toContain('@ a › b')
    expect(readFileSync(out).subarray(0, 4).toString()).toBe('RIFF')
  })

  it('compares the same named caret walk with and without label melodies', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'spw-hear-walk-compare-'))
    const out = path.join(dir, 'walk.wav')
    const text = await printed('hear', '--line', '{_pot x }_pot', '--out', out, '--walk',
      '--ear', '^ear{ =voice[wayfind] }', '--compare', '^ear{ =voice[wayfind] =labels[off] }')
    expect(text).toContain('2 caret steps')
    expect(text).toContain('compare (wayfind vs wayfind)')
    expect(readFileSync(path.join(dir, 'walk.b.wav')).length).toBeLessThan(readFileSync(out).length)
  })

  it.runIf(process.platform === 'darwin')('says a close by name when no spoken clause ends it, with speech decoded from say', async () => {
    const out = path.join(mkdtempSync(path.join(tmpdir(), 'spw-hear-speak-')), 'speak.wav')
    const plain = path.join(path.dirname(out), 'plain.wav')
    const text = await printed('hear', '--line', '{_pot x }_pot', '--out', out, '--ear', '^ear{ =voice[wayfind] }', '--speak', '--rate', '400')
    await printed('hear', '--line', '{_pot x }_pot', '--out', plain, '--ear', '^ear{ =voice[wayfind] }')
    expect(text).toContain('say   ')
    expect(text).toContain('+ speak(400 wpm)')
    // The spoken clips are decoded, trimmed and levelled into the take, so it outlasts the clicks alone.
    expect(readFileSync(out).length).toBeGreaterThan(readFileSync(plain).length)
  }, 30_000) // each distinct phrase is one run of say, about a second each when cold

  it('sounds structural changes relative to a supplied region and prints their paths', async () => {
    const out = path.join(mkdtempSync(path.join(tmpdir(), 'spw-hear-region-')), 'region.wav')
    const source = file('#>first\n^root{ branch{ task{ old } } }\n#>second\n^root{ task{ new } lamp[on] }')
    const text = await printed('hear', `${source}#second`, '--against', `${source}#first`, '--out', out)
    expect(text).toContain('moved {root › {branch › {task → {root › {task')
    expect(text).toContain('shared {root')
    expect(text).toContain('added {root › [lamp')
    expect(text).toContain('voice wayfind')
    expect(readFileSync(out).length).toBeGreaterThan(44)
  })
})

describe('spw part', () => {
  afterEach(() => vi.restoreAllMocks())

  const PLAN = '#>plan\nhosts{\n door{ ~#status: "open"\n k: 1\n see: ~"#lamp" }\n lamp{ on: true }\n}\n'

  it('lists what can be selected, and reads each selector as seed compiles it', async () => {
    const listed = await printed('part', file(PLAN))
    expect(listed).toMatch(/hosts\.door\.~#status\s+field\s+3/)
    const read = (await printed('part', file(PLAN), 'door.}', 'door.]', 'door.)', 'door.>', 'missing')).split('\n')
    expect(read).toContain('  value: {"~#status":"open","k":1,"see":{"~":"~\\"#lamp\\""}}')
    expect(read).toContain('  ~#status: "open"')
    expect(read).toContain('  holders: hosts  anchor: #>plan')
    expect(read).toContain('  ~"#lamp" → hosts.lamp  line 5')
    expect(read).toContain('missing  (no part)')
  })

  it('gives the compiled parts and the parses paid as JSON', async () => {
    const json = JSON.parse(await printed('part', file(PLAN), 'lamp.)', '--json'))
    expect(json.data.selectors[0].parts[0]).toMatchObject({ key: 'hosts.lamp', reading: 'scene', scene: { holders: ['hosts'], beside: ['hosts.door'] } })
    expect(json.summary.parses).toBe(0)
    await expect(runSpwCli(['node', 'spw', 'part', file(PLAN), 'a b'])).rejects.toThrow('is not foo')
  })

  it('writes each part as a Spw card whose value reads back to the part read as JSON', async () => {
    const plan = file(PLAN)
    const cards = await printed('part', plan, 'door.}', 'door.]', 'door.)', 'door.>', '--spw')
    expect(parse(cards).errors).toEqual([])
    const json = JSON.parse(await printed('part', plan, 'door.}', '--json'))
    // A card's title is its selector, one quoted name, so the card is itself a part a selector reaches.
    // Read through the facet's name: the annotation rule drops the colon before .{ (~#value reads true).
    expect(compileParts(cards, '"hosts.door.}".value.}')[0]!.value).toEqual(json.data.selectors[0].parts[0].value)
    expect(cards).toContain('~#refs: #[ ~"#lamp" @hosts.lamp ]')
    expect(cards).toContain('~#status: "open"')
  })
})

