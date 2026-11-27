import { promises as fs } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import {
  analyzeCorpusParticles,
  analyzeParticleField,
  formatParticleEcologySpw,
  formatParticleFieldSpw,
  type CorpusParticleEcology,
  type ParticleFieldReport,
} from '@spwashi/spw-seed'
import { formatJsonEnvelope } from './envelope'
import { collectSpwFiles } from './fs-walk'
import { emitDetail, emitHeader, formatTable } from './view'
import { resolveCliInput } from './workspace'

export interface RunParticlesInspectionOptions {
  file?: string
  targets?: string[]
  source?: string
  json?: boolean
  showSpw?: boolean
  limit?: number
}

export async function runParticlesInspection(
  options: RunParticlesInspectionOptions,
): Promise<ParticleFieldReport | CorpusParticleEcology> {
  if (options.source !== undefined) {
    const label = options.file ?? '<memory>'
    const field = analyzeParticleField(options.source, {
      uri: label.startsWith('<') ? undefined : label,
    })
    return renderSingleField(field, label, options)
  }

  const rawTargets = options.targets?.length ? options.targets : options.file ? [options.file] : ['.']
  const resolvedPaths = await Promise.all(rawTargets.map((t) => resolveCliInput(t)))

  if (resolvedPaths.length === 1) {
    const stat = await fs.stat(resolvedPaths[0]!).catch(() => null)
    if (stat?.isFile()) {
      const label = path.relative(process.cwd(), resolvedPaths[0]!) || rawTargets[0]!
      const text = await fs.readFile(resolvedPaths[0]!, 'utf8')
      const field = analyzeParticleField(text, { uri: label })
      return renderSingleField(field, label, options)
    }
  }

  const fileSet = new Set<string>()
  for (const target of resolvedPaths) {
    for (const f of await collectSpwFiles(target)) fileSet.add(f)
  }
  const files = [...fileSet].sort()
  const fields: ParticleFieldReport[] = []
  for (const f of files) {
    try {
      const text = await fs.readFile(f, 'utf8')
      const rel = path.relative(process.cwd(), f) || f
      fields.push(analyzeParticleField(text, { uri: rel }))
    } catch {
      // skip unreadable
    }
  }

  const ecology = analyzeCorpusParticles(fields)

  if (options.json) {
    console.log(formatJsonEnvelope('inspect.particles', ecology))
    return ecology
  }

  if (options.showSpw) {
    console.log(formatParticleEcologySpw(ecology))
    return ecology
  }

  const limit = options.limit ?? 16
  emitHeader('inspect', {
    plane: 'particle_ecology',
    surfaces: ecology.surfaceCount,
    lenses: ecology.lenses.length,
    hazards: ecology.totals.hazards,
  })
  console.log(
    formatTable(
      ['lens (#:)', 'uses', 'files', 'focuses', 'bits', 'top_focus', 'header_bits', 'frame_bits'],
      ecology.lenses.slice(0, limit).map((l) => [
        `#:${l.lens}`,
        String(l.uses),
        String(l.files),
        String(l.distinctFocuses),
        l.bits.toFixed(3),
        l.topFocus ? `#!${l.topFocus} (${Math.round(l.topShare * 100)}%)` : '—',
        l.bySlot.header.bits.toFixed(2),
        l.bySlot.frame_head.bits.toFixed(2),
      ]),
    ),
  )
  for (const edge of ecology.liftEdges.slice(0, 6)) {
    emitDetail(`lift=${edge.lift}  ${edge.left} <-> ${edge.right}  (${edge.coFiles} files)`)
  }
  for (const cluster of ecology.clusters.slice(0, 5)) {
    if (cluster.surfaceCount >= 2) {
      emitDetail(`cluster ×${cluster.surfaceCount}  [${cluster.signature.join(' ; ')}]`)
    }
  }
  return ecology
}

function renderSingleField(
  field: ParticleFieldReport,
  label: string,
  options: RunParticlesInspectionOptions,
): ParticleFieldReport {
  if (options.json) {
    console.log(formatJsonEnvelope('inspect.particles', field))
    return field
  }

  if (options.showSpw) {
    console.log(formatParticleFieldSpw(field))
    return field
  }

  emitHeader('inspect', {
    plane: 'particles',
    file: label,
    anchors: field.counts.anchor,
    lenses: field.counts.lens,
    focuses: field.counts.focus,
    fields: field.counts.field,
    readings: field.counts.reading,
  })
  console.log(
    formatTable(
      ['slot', 'marks', 'bound', 'enclosing'],
      field.runs.slice(0, options.limit ?? 24).map((r) => [
        r.slot,
        r.particles.map((p) => `#${p.aim}${p.name}`).join(' '),
        r.boundLabel ?? r.boundKind ?? '—',
        r.enclosingLabel ?? '—',
      ]),
    ),
  )
  for (const h of field.hazards) {
    emitDetail(`hazard L${h.line}  ${h.kind}: ${h.detail}`)
  }
  return field
}
