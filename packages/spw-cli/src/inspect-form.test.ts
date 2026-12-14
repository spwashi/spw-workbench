import { describe, expect, it, vi } from 'vitest'
import { inspectForm, parse } from '@spwashi/spw-seed'
import { formatFormInspection } from './inspect-form'
import { runSpwInspectCli } from './inspect'

describe('inspect form', () => {
  it('exposes the selected word and canonical role without dispatch', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await runSpwInspectCli(['node', 'inspect', 'form', '--text', '.[word]{$[form]{remember{rain}?}}', '--json'])
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).data).toMatchObject({
      status: 'read', evaluated: false, selection: { value: 'remember' },
    })
    log.mockRestore()
  })

  it('prints missing roles and a parseable Spw card', () => {
    const result = inspectForm('.[frames.label]{$[form]{remember{rain}?}}')
    expect(formatFormInspection(result)).toContain('frames.label → missing')
    expect(formatFormInspection(result)).toContain('subject remember')
    expect(parse(formatFormInspection(result, true)).completeness.complete).toBe(true)
  })
})
