import { describe, expect, it } from 'vitest'
import { parse } from '@spwashi/spw-seed'
import { interpretSeed } from './interpreter'

function read(source: string) {
  const parsed = parse(source)
  expect(parsed.completeness.complete).toBe(true)
  return interpretSeed(parsed.ast!)
}

describe('explicit dot access', () => {
  it.each([
    'descriptor.accessMode',
    'path: descriptor.accessMode',
    'path: "descriptor.accessMode"',
    '"descriptor.accessMode"',
    'missing, path: descriptor.accessMode',
    'path: descriptor.accessMode, missing',
  ])('reads %s from the focused register', frame => {
    const result = read('.[' + frame + ']{$}')
    expect(result.value).toBe('context')
    expect(result.registers.entries[result.registers.focusKey]!.meta.writes).toBe(0)
  })

  it('keeps named metadata and pathless facets separate from positional lookup', () => {
    expect(read('.[value: descriptor.accessMode]{$}').value).toMatchObject({ descriptor: { accessMode: 'context' } })
    expect(read('.{$}').value).toMatchObject({ descriptor: { accessMode: 'context' } })
    expect(read('a.b.c').value).toBe('a.b.c')
  })

  it.each(['descriptor.missing', 'descriptor.constructor', 'toString'])('returns undefined for absent field %s', key => {
    expect(read('.[' + key + ']{$}').value).toBeUndefined()
  })
})
