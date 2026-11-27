import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse } from '@spwashi/spw-seed'
import { runSpwInspectCli } from './inspect'
import { runSpwGeometryCli } from './geometry'

describe('spw inspect kinematics & Card Law CLI outputs', () => {
  afterEach(() => vi.restoreAllMocks())

  it('emits a parseable --spw card for spw inspect kinematics --text', async () => {
    const out: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      out.push(args.join(' '))
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await runSpwInspectCli([
      'node',
      'inspect',
      'kinematics',
      '--text',
      '<attention>(timeline)[quiet]{ ~notice ; ?hold ; !write }',
      '--spw',
    ])

    const spw = out.join('\n')
    expect(spw).toContain('^["scene_kinematics"]')
    const parsed = parse(spw, { eventPolicy: 'diagnostics' })
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toEqual([])
  })

  it('supports the scene alias and --json output', async () => {
    const out: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      out.push(args.join(' '))
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await runSpwInspectCli([
      'node',
      'inspect',
      'scene',
      '.agents/plans/living-language-kinematics/living-language-kinematics.spw',
      '--json',
    ])

    const payload = JSON.parse(out.join('\n'))
    expect(payload.ok).toBe(true)
    expect(payload.data.schema).toBe('spw.kinematics/1')
    expect(payload.data.beatCount).toBeGreaterThanOrEqual(4)
  })

  it('emits 0-error parseable Spw cards from spw form --resonance --spw', async () => {
    const out: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      out.push(args.join(' '))
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await runSpwGeometryCli([
      'node',
      'form',
      '.agents/plans/living-language-kinematics/living-language-kinematics.spw',
      '--resonance',
      '--spw',
    ])

    const spw = out.join('\n')
    expect(spw).toContain('^["form_geometry"]')
    expect(spw).toContain('^["resonance"]')
    const parsed = parse(spw, { eventPolicy: 'diagnostics' })
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toEqual([])
  })
})
