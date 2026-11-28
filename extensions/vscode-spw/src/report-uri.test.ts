import { describe, expect, it } from 'vitest'
import { reportPath, reportSlug } from './report-uri'

describe('report addresses', () => {
  it('slugs a title, splitting camel case', () => {
    expect(reportSlug('Spw source inspection')).toBe('spw-source-inspection')
    expect(reportSlug('spw particleField')).toBe('spw-particle-field')
    expect(reportSlug('  ')).toBe('report')
  })

  it('names the tab for the report and its folder for the file it read', () => {
    expect(reportPath('Spw form', 'markdown', '/repo/.agents/plans/x/wip.spw')).toBe('/wip.spw/spw-form.md')
    expect(reportPath('spw kinematics', 'spw', 'C:\\repo\\a.spw')).toBe('/a.spw/spw-kinematics.spw')
    expect(reportPath('Spw corpus refactor plan', 'json')).toBe('/spw-corpus-refactor-plan.json')
  })

  it('keeps one address per report, language and file, so a rerun lands on the same tab', () => {
    const once = reportPath('Spw cache', 'markdown', '/r/a.spw')
    expect(reportPath('Spw cache', 'markdown', '/r/a.spw')).toBe(once)
    expect(reportPath('spw cache', 'spw', '/r/a.spw')).not.toBe(once)
  })
})
