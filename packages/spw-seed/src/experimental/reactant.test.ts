/**
 * One read of an expression as a reactant: each mark's role, the charge, the
 * hands free at each edge, and the reader's verdict with its bracket and key
 * holes, so a host brings two expressions together without counting
 * brackets or guessing at colons itself.
 */
import { describe, expect, it } from 'vitest'
import { REACTANT_SCHEMA, keyAffinity, readReactant } from './reactant'

const roles = (source: string) => readReactant(source)!.atoms.map((atom) => `${atom.value}:${atom.role}`).join(' ')

describe('readReactant', () => {
  it('reads nothing from an empty source', () => {
    expect(readReactant('')).toBeNull()
    expect(readReactant('   ')).toBeNull()
  })

  it('reads a whole single expression as read, with no hands', () => {
    const word = readReactant('spwashi[29]')!
    expect(word).toMatchObject({ schema: REACTANT_SCHEMA, verdict: 'read', charge: 0, hands: { left: false, right: false }, owed: '' })
    expect(word.counts).toEqual({ words: 2, marks: 0, opens: 1, closes: 1, particles: 0, holes: 0 })
  })

  it('reads an open bracket as charge +1, a right hand, and the close owed', () => {
    const open = readReactant('spwashi[29')!
    expect(open).toMatchObject({ verdict: 'open', charge: 1, hands: { left: false, right: true }, owed: ']' })
    expect(open.holes.map((hole) => hole.head)).toEqual(['spwashi'])
    expect(readReactant('a[b<c')!.owed).toBe('>]')
  })

  it('reads a bracket left open inside a closed one as a pocket where it stands, not as something owed at the end', () => {
    const inner = readReactant('{ a(one, b }')!
    expect(inner).toMatchObject({ verdict: 'open', charge: 1, hands: { left: false, right: false }, owed: '' })
    expect(inner.pockets).toMatchObject([{ kind: 'close', close: ')', at: { column: 12 }, depth: 1 }])
    expect(readReactant('{ a(b } c[')!.owed).toBe(']')
    expect(readReactant('a ) b (')!.hands.right).toBe(true)
  })

  it('reads a key with no value as a right hand and a key hole', () => {
    const key = readReactant('role:')!
    expect(key).toMatchObject({ verdict: 'open', charge: 0, hands: { left: false, right: true } })
    expect(key.keyHoles.map((hole) => hole.key)).toEqual(['role'])
    expect(key.atoms.at(-1)).toMatchObject({ value: ':', kind: 'key', role: 'key' })
  })

  it('reads spwashi[29, role: with both a key and a close owed', () => {
    const both = readReactant('spwashi[29, role:')!
    expect(both).toMatchObject({ verdict: 'open', charge: 1, owed: ']' })
    expect(both.keyHoles.map((hole) => [hole.key, hole.kind])).toEqual([['role', 'parameter']])
    expect(roles('spwashi[29, role:')).toBe('spwashi:matter [:open 29:matter ,:join role:matter ::key')
  })

  it('reads a concept holding its key open as open with no edge hands', () => {
    const concept = readReactant('<foo:>[~#foo]')!
    expect(concept).toMatchObject({ verdict: 'open', charge: 0, hands: { left: false, right: false } })
    expect(concept.keyHoles.map((hole) => [hole.key, hole.depth])).toEqual([['foo', 1]])
    expect(concept.counts.particles).toBe(1)
  })

  it('gives each mark its role from where it stands', () => {
    expect(roles('^x')).toBe('^:prefix x:matter')
    expect(roles('^^x')).toBe('^:prefix ^:prefix x:matter')
    expect(roles('x -> y')).toBe('x:matter ->:join y:matter')
    // The parse reads `.count` after a closed frame as its own root acting on
    // `count`, so the dot is a prefix there, not a join.
    expect(roles('spwashi[29].count')).toBe('spwashi:matter [:open 29:matter ]:close .:prefix count:matter')
  })

  it('takes a mark’s role from where the parse places it', () => {
    // `x %` reads as two roots: the `%` stands alone, a hand on the right.
    const spaced = readReactant('x %')!
    expect(spaced.verdict).toBe('ambiguous')
    expect(spaced.atoms.at(-1)).toMatchObject({ value: '%', role: 'lone', from: 'tree' })
    expect(spaced.hands).toEqual({ left: false, right: true })
    // Glued, the same `%` acts after `x`; around it, before and after.
    expect(roles('x%')).toBe('x:matter %:postfix')
    expect(roles('%x%')).toBe('%:prefix x:matter %:postfix')
    expect(roles('%[a]')).toBe('%:prefix [:open a:matter ]:close')
  })

  it('reads separators as joins wherever the parse writes them', () => {
    expect(roles('{ a, b, }')).toBe('{:open a:matter ,:join b:matter ,:lone }:close')
    expect(roles('a => b')).toBe('a:matter =>:join b:matter')
    expect(readReactant('x[a, b]')!.atoms.find((atom) => atom.value === ',')).toMatchObject({ role: 'join', from: 'tree' })
  })

  it('falls back to neighbours for marks the parse does not place', () => {
    const prose = readReactant('-> x')!
    expect(prose.verdict).toBe('unread')
    expect(prose.atoms[0]).toMatchObject({ value: '->', role: 'join', from: 'neighbours' })
    // Doubled `=` is now two configuration marks, not an unparsed COMPARISON token.
    expect(readReactant('==x')!.verdict).toBe('read')
  })

  it('reads a loose mark at an edge as a hand on that side', () => {
    expect(readReactant('^x')!.hands).toEqual({ left: true, right: false })
    expect(readReactant('x ->')!.hands).toEqual({ left: false, right: true })
    expect(readReactant('^')!.hands).toEqual({ left: true, right: true })
  })

  it('reads a lone mark the parse leaves at the start as a hand on the left', () => {
    // `^ 29` reads as two roots: the `^` stands alone, a hand on the left.
    const spaced = readReactant('^ 29')!
    expect(spaced.atoms[0]).toMatchObject({ value: '^', role: 'lone', from: 'tree' })
    expect(spaced.hands).toEqual({ left: true, right: false })
  })

  it('reads two roots side by side as ambiguous', () => {
    expect(readReactant('a b')!.verdict).toBe('ambiguous')
  })

  it('reads a word and a dot the lexer fuses as one word', () => {
    expect(readReactant('a.b')!.counts.words).toBe(1)
  })

  it('reads a particle as a particle, with no hand after it', () => {
    expect(readReactant('#>anchor')).toMatchObject({ verdict: 'read', hands: { left: false, right: false }, counts: { particles: 1 } })
  })
})

describe('pockets', () => {
  const pockets = (source: string) => readReactant(source)!.pockets.map((pocket) => `${pocket.kind}:${pocket.key ?? pocket.close ?? '_'}@${pocket.at.offset}`)

  it('lists a key hole inside a closed frame as a pocket though no hand reaches it', () => {
    const closed = readReactant('spwashi[29, role:]')!
    expect(closed).toMatchObject({ verdict: 'open', charge: 0, hands: { left: false, right: false } })
    expect(closed.pockets).toEqual([{ kind: 'key', key: 'role', at: closed.keyHoles[0]!.at, depth: 1 }])
  })

  it('lists a key owed its value and a bracket owed its close as two pockets', () => {
    expect(pockets('spwashi[29, role:')).toEqual(['key:role@17', 'close:]@17'])
    expect(pockets('a{b[c')).toEqual(['close:]@5', 'close:}@5'])
  })

  it('reads a written hole _ as a hole and a pocket, not a word', () => {
    const template = readReactant('x[_, b]')!
    expect(template.atoms[2]).toMatchObject({ value: '_', kind: 'hole', role: 'hole' })
    expect(template.counts).toMatchObject({ words: 2, holes: 1 })
    expect(template.verdict).toBe('read')
    expect(pockets('x[_, b]')).toEqual(['hole:_@2'])
    // A key whose value is _ is not a key hole: the hole is the pocket.
    expect(pockets('role: _')).toEqual(['hole:_@6'])
  })

  it('lists no pocket for a closed empty frame, which is finished', () => {
    expect(readReactant('x[]')).toMatchObject({ verdict: 'read', charge: 0, pockets: [] })
  })
})

describe('bracket sides', () => {
  const slots = (source: string, mark: string) => readReactant(source)!.atoms.find((atom) => atom.value === mark)?.slots

  it('says which side of a mark its bracket is written on', () => {
    expect(slots('x%[count]', '%')).toEqual({ before: [], after: ['frame'] })
    expect(slots('x[count]%', '%')).toEqual({ before: ['frame'], after: [] })
    expect(slots('%[a]', '%')).toEqual({ before: [], after: ['frame'] })
    expect(slots('x%', '%')).toBeUndefined()
  })
})

describe('keyAffinity', () => {
  const into = (value: string, holder: string) => {
    const found = keyAffinity(readReactant(value)!, readReactant(holder)!)
    return found && `${found.hole.key} by ${found.by}`
  }

  it('reads the keys a value’s mode names and the keys a frame names with ~#', () => {
    expect(readReactant('developer[role]')!.modes).toEqual(['role'])
    expect(readReactant('developer[role, team]')!.modes).toEqual(['role', 'team'])
    expect(readReactant('<foo:>[~#foo]')!.named).toEqual(['foo'])
    expect(readReactant('spwashi[29]')!.modes).toEqual([])
    expect(readReactant('a b')!.modes).toEqual([])
  })

  it('sends a value whose mode names a key to that key', () => {
    expect(into('developer[role]', 'spwashi[29, role:')).toBe('role by mode')
    expect(into('developer[role]', '<role:>[~#role]')).toBe('role by mode')
    expect(into('developer[role, team]', '{ role: , team: }')).toBe('role by mode')
  })

  it('gives a value whose mode names another key no place', () => {
    expect(into('developer[team]', 'spwashi[29, role:')).toBeNull()
  })

  it('sends a bare value to the key the holder names with ~#', () => {
    expect(into('developer', '<foo:>[~#foo]')).toBe('foo by named')
  })

  it('sends a bare value to the only open key', () => {
    expect(into('developer', 'spwashi[29, role:')).toBe('role by edge')
    expect(into('developer', 'spwashi[29, role:]')).toBe('role by edge')
  })

  it('gives a bare value no place among several unaimed keys until the holder aims one', () => {
    expect(into('x', '{ a: , b: }')).toBeNull()
    expect(into('sam', 'spwashi[29, role:, team:]')).toBeNull()
    expect(into('sam', 'spwashi[29, role:, team:, ~#role]')).toBe('role by named')
    expect(into('developer[role]', 'spwashi[29, role:, team:]')).toBe('role by mode')
  })

  it('reads the frame on an operation’s head as its own', () => {
    expect(readReactant('developer[team]~')!.modes).toEqual(['team'])
    expect(readReactant('<foo:,bar:>[~#foo]~')!.named).toEqual(['foo'])
    expect(into('developer[team]~', 'role:')).toBeNull()
    expect(into('x', '<foo:,bar:>[~#foo]~')).toBe('foo by named')
  })

  it('finds no place where no key is open', () => {
    expect(into('developer[role]', 'spwashi[29]')).toBeNull()
    expect(into('x', 'role: developer')).toBeNull()
  })
})
