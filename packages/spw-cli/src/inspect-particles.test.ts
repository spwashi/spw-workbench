import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parse } from '@spwashi/spw-seed'
import { describe, expect, it, vi } from 'vitest'
import { emitPackFromSource } from './emit/index'
import { runSpwInspectCli } from './inspect'
import { runSpwMutateCli } from './mutate'
import { runSpwSkimCli } from './skim'

describe('spw inspect particles & mounted-consumer CLI parity', () => {
  it('emits a 0-error parseable Spw card from spw inspect particles --spw (and lattice alias)', async () => {
    const out: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => out.push(args.join(' ')))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await runSpwInspectCli([
      'node',
      'spw',
      'inspect',
      'lattice',
      '--text',
      '#>sample\n#:layer #!semantics ~#lens(formal structure)\n^["claim_a"]{ #:claim #!settled statement: "Fact." }',
      '--spw',
    ])

    const card = out.join('\n')
    expect(card).toContain('^["particle_field"]')
    expect(card).toContain('~#schema: spw.particles/1')
    expect(parse(card).errors).toHaveLength(0)
    vi.restoreAllMocks()
  })

  it('computes corpus particle ecology card over a directory with 0 parse errors', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spw-particles-dir-'))
    await fs.writeFile(path.join(dir, 'a.spw'), '#>a\n#:layer #!semantics\n#:form #!glossary\n^["x"]{ a: 1 }\n', 'utf8')
    await fs.writeFile(path.join(dir, 'b.spw'), '#>b\n#:layer #!pragmatics\n#:form #!protocol\n^["x"]{ b: 2 }\n', 'utf8')

    const out: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => out.push(args.join(' ')))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await runSpwInspectCli(['node', 'spw', 'inspect', 'particles', dir, '--spw'])
    const card = out.join('\n')
    expect(card).toContain('^["particle_ecology"]')
    expect(card).toContain('~#schema: spw.particle.ecology/1')
    expect(parse(card).errors).toHaveLength(0)

    vi.restoreAllMocks()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('preserves all *says lines in emit ir and renders non-empty social pack output', () => {
    const src = `
^["emit"]{
 *says: "First observation from the bench."
 *says: "Second observation with clear measure."
 ~#door: "spw.quest"
}
`
    const res = emitPackFromSource(src, 'sample.spw', { host: 'social' })
    expect(res.ir.says).toEqual([
      'First observation from the bench.',
      'Second observation with clear measure.',
    ])
    expect(res.ir.slots.says).toContain('First observation from the bench.')
    expect(res.ir.slots.says).toContain('Second observation with clear measure.')
    expect(res.pack.text).toContain('First observation from the bench.')
    expect(res.pack.text).toContain('Second observation with clear measure.')
  })

  it('accepts absolute paths in outline/skim and mutate, and supports mutate --line', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spw-abs-cli-'))
    const file = path.join(dir, 'abs.spw')
    await fs.writeFile(file, '^["frame"]{\n  a: 1\n}\n', 'utf8')

    const logs: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => logs.push(args.join(' ')))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await runSpwSkimCli(['node', 'spw', 'outline', file, '--json'])
    const outlineJson = JSON.parse(logs.join('\n'))
    expect(outlineJson.outline.some((o: { label: string }) => o.label === 'frame')).toBe(true)

    logs.length = 0
    await runSpwMutateCli(['node', 'spw', 'mutate', file, '--dry-run', '--json'])
    const mutateJson = JSON.parse(logs.join('\n'))
    expect(mutateJson.files).toBe(1)

    logs.length = 0
    await runSpwMutateCli(['node', 'spw', 'mutate', '--line', '!["hello"]   '])
    expect(logs.join('\n').trim()).toContain('!["hello"]')

    vi.restoreAllMocks()
    await fs.rm(dir, { recursive: true, force: true })
  })
})
