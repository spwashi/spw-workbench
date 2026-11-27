import { promises as fs } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import {
  formatSceneKinematicsSpw,
  measureSceneKinematics,
  type SceneKinematicsReport,
} from '@spwashi/spw-seed'
import { formatJsonEnvelope } from './envelope'
import { emitDetail, emitHeader, formatTable } from './view'
import { resolveCliInput } from './workspace'

export interface RunKinematicsInspectionOptions {
  file?: string
  source?: string
  json?: boolean
  showSpw?: boolean
}

export async function runKinematicsInspection(
  options: RunKinematicsInspectionOptions,
): Promise<SceneKinematicsReport> {
  let label = options.file ?? '<memory>'
  let source = options.source
  if (source === undefined) {
    if (!options.file) {
      throw new Error('spw inspect kinematics: pass a file, --stdin, or --text')
    }
    const resolved = await resolveCliInput(options.file)
    label = path.relative(process.cwd(), resolved) || options.file
    source = await fs.readFile(resolved, 'utf8')
  }

  const report = measureSceneKinematics(source, {
    uri: label.startsWith('<') ? undefined : label,
  })

  if (options.json) {
    console.log(formatJsonEnvelope('inspect.kinematics', report))
    return report
  }

  if (options.showSpw) {
    console.log(formatSceneKinematicsSpw(report))
    return report
  }

  emitHeader('inspect', {
    plane: 'kinematics',
    file: label,
    regime: report.regime,
    beats: report.beatCount,
  })
  console.log(
    formatTable(
      ['metric', 'value'],
      [
        ['regime', report.regime],
        ['beats', String(report.beatCount)],
        ['inertia', String(report.inertia)],
        ['velocity', String(report.velocity)],
        ['momentum', String(report.momentum)],
        ['anchorMass', String(report.anchorMass)],
        ['driveForce', String(report.driveForce)],
        ['x_post', `${report.channels.xPost.charCount} chars · clean=${report.channels.xPost.clean}`],
        ['midjourney', `ready=${report.channels.midjourney.ready} · concepts=${report.channels.midjourney.concepts.join(',') || '—'}`],
        ['model_brief', `parseClean=${report.channels.modelBrief.parseClean} · wonders=${report.channels.modelBrief.openWonders}`],
      ],
    ),
  )
  for (const pivot of report.pivots) {
    emitDetail(`pivot  ${pivot}`)
  }
  return report
}
