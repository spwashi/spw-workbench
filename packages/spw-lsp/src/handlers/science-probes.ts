/**
 * Live Particle-Theory, Kinematics, & Intermediate-Form Probes for spw-lsp
 *
 * Exposes `spw/kinematics`, `spw/particleField`, and `spw/particleEcology`
 * with 0-error `dualReadSpw` cards, plus `dualReadSpw` formatters for
 * `spw/surfaceProfile`, `spw/geometry`, and `spw/geometricResonance`.
 */

import path from 'node:path'
import {
  analyzeCorpusParticles,
  analyzeParticleField,
  facet,
  formatGeometrySpw,
  formatParticleEcologySpw,
  formatParticleFieldSpw,
  formatResonanceAsSpw,
  formatSceneKinematicsSpw,
  formatSpwCard,
  inspectGeometry,
  measureSceneKinematics,
  type CorpusParticleEcology,
  type GeometricResonanceReport,
  type ParticleFieldReport,
  type SceneKinematicsReport,
} from '@spwashi/spw-seed'
import type { HandlerDeps } from '../types'

async function resolveProbeSource(
  params: { uri?: string; text?: string } | undefined,
  deps: HandlerDeps,
): Promise<{ source: string; uri: string | null; rel?: string }> {
  let source = typeof params?.text === 'string' ? params.text : ''
  const uri = typeof params?.uri === 'string' ? params.uri : null
  if (typeof params?.text !== 'string' && uri) {
    source = (await deps.getDocumentText(uri)) ?? ''
  }
  const filePath = uri ? deps.pathFromUri(uri) : null
  const rel = filePath ? path.relative(deps.workspaceRoot, filePath) : undefined
  return { source, uri, rel }
}

export interface KinematicsProbeEnvelope extends SceneKinematicsReport {
  dualReadSpw: string
}

export interface ParticleFieldProbeEnvelope extends ParticleFieldReport {
  dualReadSpw: string
}

export interface ParticleEcologyProbeEnvelope extends CorpusParticleEcology {
  dualReadSpw: string
}

export async function kinematicsProbe(
  params: { uri?: string; text?: string } | undefined,
  deps: HandlerDeps,
): Promise<KinematicsProbeEnvelope> {
  const { source, uri, rel } = await resolveProbeSource(params, deps)
  const report = measureSceneKinematics(source, { uri: rel || uri || '<memory>' })
  return {
    ...report,
    dualReadSpw: formatSceneKinematicsSpw(report),
  }
}

export async function particleFieldProbe(
  params: { uri?: string; text?: string } | undefined,
  deps: HandlerDeps,
): Promise<ParticleFieldProbeEnvelope> {
  const { source, uri, rel } = await resolveProbeSource(params, deps)
  const doc = uri ? deps.serverIndex.getDocument(uri) : null
  const parsed = doc?.text === source ? doc.parseResult : undefined
  const report = analyzeParticleField(source, {
    uri: rel || uri || '<memory>',
    parsed,
  })
  return {
    ...report,
    dualReadSpw: formatParticleFieldSpw(report),
  }
}

export function particleEcologyProbe(deps: HandlerDeps): ParticleEcologyProbeEnvelope {
  const fields: ParticleFieldReport[] = []
  for (const [uri, doc] of deps.serverIndex.allDocuments()) {
    const rel = path.relative(deps.workspaceRoot, doc.filePath) || uri
    fields.push(
      analyzeParticleField(doc.text, {
        uri: rel,
        parsed: doc.parseResult,
      }),
    )
  }
  const ecology = analyzeCorpusParticles(fields)
  return {
    ...ecology,
    dualReadSpw: formatParticleEcologySpw(ecology),
  }
}

export function formatGeometryProbeSpw(source: string, label?: string): string {
  return formatGeometrySpw(inspectGeometry(source), label)
}

export function formatGeometricResonanceProbeSpw(
  report: GeometricResonanceReport,
  label?: string,
): string {
  return formatResonanceAsSpw(report, label)
}

export function formatSurfaceProfileSpw(profile: {
  uri: string | null
  channel: string
  dialectAllowed: boolean
  preprocessed: boolean
  stack: Record<string, unknown>
  experimental: { known: string[]; unknown: string[] }
  flow: { summary: string }
  probeMeasure: string
}): string {
  const stack = profile.stack ?? {}
  return formatSpwCard('surface_profile', [
    facet.path('uri', profile.uri ?? '_'),
    facet.atom('channel', profile.channel),
    facet.flag('dialect_allowed', profile.dialectAllowed),
    facet.flag('preprocessed', profile.preprocessed),
    facet.group('stack', [
      facet.atom('dialect', String(stack.dialect ?? '_')),
      facet.atom('dialect_source', String(stack.dialectSource ?? '_')),
      facet.atom('review', String(stack.review ?? '_')),
      facet.atom('format', String(stack.format ?? '_')),
      facet.atom('lex', String(stack.lex ?? '_')),
      facet.atom('reading', String(stack.reading ?? '_')),
      facet.atom('geometry', String(stack.geometry ?? '_')),
      facet.atom('boundary', String(stack.boundary ?? '_')),
      facet.atom('prose_ground', String(stack.proseGround ?? '_')),
      facet.atom('context_mode', String(stack.contextMode ?? '_')),
    ]),
    facet.group('experimental', [
      facet.list('known', profile.experimental.known),
      facet.list('unknown', profile.experimental.unknown),
    ]),
    facet.str('flow', profile.flow.summary || '_'),
    facet.str('probes', profile.probeMeasure || '_'),
  ])
}
