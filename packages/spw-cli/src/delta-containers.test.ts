import { describe, expect, it } from 'vitest'
import { parse } from '@spwashi/spw-seed'
import { containersJson, formatContainersSpw, relateRevisionContainers } from './delta-containers'

describe('spw delta --containers', () => {
  it('prints a card that reads back as Spw, with counts and one line per change', () => {
    const revision = relateRevisionContainers('root{ hall{ task{ x } } }', 'root{ task{ x } lamp[on] }')
    const card = formatContainersSpw(revision)
    expect(card).toContain('counts: .{ shared: 1, moved: 1, changed_kind: 0, added: 1, removed: 1, ambiguous: 0 }')
    expect(card).toContain('"moved {root › {hall › {task → {root › {task"')
    const read = parse(card, { eventPolicy: 'none' })
    expect(read.errors).toEqual([])
    expect(read.completeness.complete).toBe(true)
  })

  it('says why two revisions were not compared, in the card and the JSON', () => {
    const revision = relateRevisionContainers('a{', 'a{ }')
    expect(formatContainersSpw(revision)).toContain('compared: "no"')
    expect(containersJson(revision)).toMatchObject({ compared: false, counts: null, changes: [] })
    expect(containersJson(relateRevisionContainers('a{ b{ } }', 'a{ }')).changes).toEqual([
      { kind: 'removed', identifier: 'b', text: 'removed {a › {b' },
    ])
  })
})
