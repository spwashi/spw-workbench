/**
 * Particle-Theory Enrichment & Intermediate-Card Hovers for spw-lsp
 *
 * 1. `intermediateCardHover`: `@bc:<hex>` cite pointers, versioned schemas
 *    (`spw.*\/N`, `inspect.*\/N`, `cache.layer/1`), and exotic stances (`$#`, `=#`).
 * 2. `describeParticleBindingMarkdown`: enriches `#>` / `#:` / `#!` hovers with
 *    slot (`header|frame_head|body|tail`), forward `bound` vs `enclosing`
 *    container, `#:lens #!focus` couplet, Shannon `bits` across tracked
 *    surfaces, and PMI `lift` co-occurrences (directive-lattice ~[particle_hover_measures]).
 */

import path from 'node:path'
import { analyzeCorpusParticles, analyzeParticleField, type ParticleFieldReport } from '@spwashi/spw-seed'
import type { HandlerDeps, LspHover, LspPosition } from '../types'

const SCHEMA_LAYER_GLOSS: Record<string, { layer: string; summary: string }> = {
  'spw.particles': {
    layer: 'product + disclosure (`particle_field`)',
    summary: 'Token-true `⟨stance⟩#⟨aim⟩name` runs, couplets, forward/enclosing targets, and silence hazards.',
  },
  'spw.particle.ecology': {
    layer: 'product + disclosure (`particle_ecology`)',
    summary: 'Shannon `bits` per `#:lens`, PMI `lift` pairs, and emergent `#:lens #!focus` signature clusters.',
  },
  'spw.kinematics': {
    layer: 'product + disclosure (`scene_kinematics`)',
    summary: 'In-place semantic inertia, velocity, momentum, regime, and channel readiness.',
  },
  'cache.layer': {
    layer: 'retention (`cache_reflection`)',
    summary: 'Multi-plane retention receipt (`editor_probe_cache`, `lsp_session_reflection`, `runtime_cache`, `corpus_memo`). Never enters `irRefKey`.',
  },
  'inspect.source': {
    layer: 'disclosure (`source`)',
    summary: 'Progressive source products (`tokens -> structure -> trace`) with explicit omission bounds.',
  },
  'inspect.spacing': {
    layer: 'disclosure (`spacing`)',
    summary: 'Exact lexical gap topology (`tight | open | cadence | episode`) and tight-dot identifier segments.',
  },
  'spw.geometry.bc': {
    layer: 'product (`cite` / bytecode)',
    summary: 'Content-addressed geometry bytecode mask for point-arm citation and follow/collapse.',
  },
  'spw.prepare': {
    layer: 'product (`path_receipt`)',
    summary: 'Dialect preprocess cut receipt pairing originalHash and preparedHash.',
  },
}

const EXOTIC_STANCE_RE = /([~$=@?^!&*%])(#>|#:|#!|#)([A-Za-z_][A-Za-z0-9_-]*)/g

export function intermediateCardHover(
  line: string,
  pos: LspPosition,
): LspHover | null {
  // 1. @bc:<hex> bytecode cite pointer
  for (const m of line.matchAll(/@bc:([0-9a-f]{6,64})\b/gi)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (pos.character >= start && pos.character < end) {
      const mask = m[1]!
      const md = [
        `**\`${m[0]}\`** — *bytecode cite pointer (point arm)*`,
        '',
        `- **Mask:** \`${mask}\` (content-addressed, soft-tag free)`,
        '- **Layer:** `product` address (`representational-disclosure.spw`)',
        '- **Law:** Mask identity survives cache eviction and never changes with session beat or attention rank.',
      ].join('\n')
      return {
        contents: { kind: 'markdown', value: md },
        range: { start: { line: pos.line, character: start }, end: { line: pos.line, character: end } },
      }
    }
  }

  // 2. Versioned intermediate product schema (spw.particles/1, cache.layer/1, inspect.source/1, ...)
  for (const m of line.matchAll(/\b([A-Za-z_][A-Za-z0-9_.-]*)\/(\d+)\b/g)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (pos.character >= start && pos.character < end) {
      const prefix = m[1]!
      const ver = m[2]!
      const known = SCHEMA_LAYER_GLOSS[prefix]
      if (known || prefix.startsWith('spw.') || prefix.startsWith('inspect.') || prefix.startsWith('source.')) {
        const md = [
          `**\`${m[0]}\`** — *intermediate product schema (v${ver})*`,
          '',
          known ? `- **Layer:** ${known.layer}\n- **Contract:** ${known.summary}` : '- **Layer:** versioned Spw disclosure contract',
          '- **Card Law:** Every Spw disclosure under this schema parses with 0 errors and names its omissions.',
        ].join('\n')
        return {
          contents: { kind: 'markdown', value: md },
          range: { start: { line: pos.line, character: start }, end: { line: pos.line, character: end } },
        }
      }
    }
  }

  // 3. Exotic stance entering resonance plane ($#e, =#p, @#x — excluding ~# which has its own trait/apposition hover)
  for (const m of line.matchAll(EXOTIC_STANCE_RE)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (pos.character < start || pos.character >= end) continue
    if (m[1] === '~') continue
    const stance = m[1]!
    const aim = m[2]!
    const name = m[3]!
    const md = [
      `**\`${m[0]}\`** — *stance-qualified particle (\`⟨${stance}⟩${aim}${name}\`)*`,
      '',
      `- **Stance:** \`${stance}\` entering the \`#\` resonance plane`,
      `- **Aim:** \`${aim}\` · **Name:** \`${name}\``,
    ].join('\n')
    return {
      contents: { kind: 'markdown', value: md },
      range: { start: { line: pos.line, character: start }, end: { line: pos.line, character: end } },
    }
  }

  return null
}

export function describeParticleBindingMarkdown(
  source: string,
  uri: string,
  lineIndex: number,
  prefix: string,
  name: string,
  deps: HandlerDeps,
): string {
  if (prefix !== '#>' && prefix !== '#:' && prefix !== '#!') return ''

  const doc = deps.serverIndex.getDocument(uri)
  const parsed = doc?.text === source ? doc.parseResult : undefined
  const field = analyzeParticleField(source, {
    uri: deps.pathFromUri(uri) ?? uri,
    parsed,
  })

  const line1 = lineIndex + 1
  const run = field.runs.find((r) =>
    r.particles.some((p) => p.line === line1 && p.aim === prefix[1] && p.name === name),
  )
  const couplet = run?.couplets.find(
    (c) => c.line === line1 && ((prefix === '#:' && c.lens === name) || (prefix === '#!' && c.focus === name)),
  )

  const lines: string[] = []
  if (run) {
    const bindDesc = run.boundLabel ?? run.boundKind ?? '*(unbound tail)*'
    const lineRef = run.boundLine ? ` (L${run.boundLine})` : ''
    let bindingLine = `Slot: \`${run.slot}\` · Binds forward: \`${bindDesc}\`${lineRef}`
    if (run.enclosingLabel && run.slot !== 'header') {
      bindingLine += ` · Enclosing: \`${run.enclosingLabel}\``
    }
    lines.push(bindingLine)
  }

  if (couplet) {
    lines.push(
      `Couplet: \`#:${couplet.lens} #!${couplet.focus}\`${couplet.reading ? ` · reading \`(${couplet.reading})\`` : ''}`,
    )
  }

  const trackedFields: ParticleFieldReport[] = []
  const documents = deps.serverIndex.allDocuments()
  if (documents.size >= 2 && (prefix === '#:' || couplet)) {
    for (const [, d] of documents) {
      trackedFields.push(
        analyzeParticleField(d.text, {
          uri: path.relative(deps.workspaceRoot, d.filePath) || d.uri,
          parsed: d.parseResult,
        }),
      )
    }
    const ecology = analyzeCorpusParticles(trackedFields)
    if (prefix === '#:') {
      const lensStats = ecology.lenses.find((l) => l.lens === name)
      if (lensStats) {
        lines.push(
          `Focus entropy: **${lensStats.bits} ${lensStats.bits === 1 ? 'bit' : 'bits'}** (${lensStats.distinctFocuses} focus${lensStats.distinctFocuses === 1 ? '' : 'es'} across ${lensStats.files} tracked surface${lensStats.files === 1 ? '' : 's'}${lensStats.topFocus ? `, top \`#!${lensStats.topFocus}\` ${Math.round(lensStats.topShare * 100)}%` : ''})`,
        )
      }
    }
    if (couplet) {
      const tokenPair = `#:${couplet.lens} #!${couplet.focus}`
      const lifts = ecology.liftEdges
        .filter((e) => e.left === tokenPair || e.right === tokenPair)
        .slice(0, 3)
        .map((e) => {
          const other = e.left === tokenPair ? e.right : e.left
          return `\`${other}\` (${e.lift}×)`
        })
      if (lifts.length > 0) {
        lines.push(`Lift partners: ${lifts.join(', ')}`)
      }
    }
  }

  const hazard = field.hazards.find((h) => h.line === line1 && h.raw.includes(name))
  if (hazard && hazard.kind !== 'unpaired_focus') {
    lines.push(`⚠ ${hazard.detail}`)
  }

  return lines.length > 0 ? lines.join('\n\n') + '\n\n' : ''
}
