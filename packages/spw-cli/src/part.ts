/**
 * spw part — a part of a surface read as far, and through the slot, its
 * selector asks (seed's partial compilation, spw.partial-compile/1).
 *
 * With no selector it lists every part's key, kind and line: what can be
 * selected. A person reads the text; a host or an agent reads --json, and can
 * ask for exactly the depth it needs rather than reading the whole file. The
 * parses paid are printed, so a reader sees what a selector cost.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { PARTIAL_COMPILE_SCHEMA, facet, formatSpwCard, formatSpwCards, partTable, writePartValue, type CompiledPart, type PartValue, type SpwCardPart } from '@spwashi/spw-seed'
import { formatJsonEnvelope } from './envelope'
import { printHelpPage } from './help'
import { splitArgs } from './line-input'
import { formatTable, meta } from './view'

export function printPartHelp(): void {
  printHelpPage({
    title: 'Spw Part — a part of a surface, read as far and through the slot its selector asks',
    usage: ['spw part <file>', 'spw part <file> <selector>...', "spw part plan.spw 'card.]' --json"],
    sections: [
      {
        title: 'Selectors',
        lines: [
          'foo      found     its key, kind, line and span; nothing inside read (no parse)',
          'foo{     opened    its direct parts named',
          'foo.}    body      what it holds, read whole into plain data, with a hash of its text',
          'foo.]    mode      what holds it so: head, operator, label, head frame, ~# notes',
          'foo.)    scene     where it stands: holders, the #> anchor above it, what is beside it (no parse)',
          'foo.>    concept   the references it writes, each resolved to a part when this surface has one',
        ],
      },
      {
        title: 'Paths',
        lines: [
          'A dotted path matches every part whose key ends with it: door{ opens every door, hosts.door{ the one in hosts.',
          'The second part keyed door is door[2]; a name that is not a word is quoted: "scripts/".}',
        ],
      },
      {
        title: 'Flags',
        lines: [
          '--json    the compiled parts, with the parses paid',
          '--spw     each part as a Spw card titled by its selector; a body is written as Spw meant to read back to the same value',
        ],
      },
    ],
  })
}

const oneLine = (value: PartValue | undefined): string => JSON.stringify(value ?? null)

function partLines(part: CompiledPart): string[] {
  const lines = [`${part.selector}  ${part.kind}  line ${part.line}`]
  if (part.parts) lines.push(`  parts: ${part.parts.map((p) => p.key).join(', ') || '(none)'}`)
  if (part.reading === 'body') lines.push(`  value: ${oneLine(part.value)}`, `  hash: ${part.hash}`)
  if (part.mode) {
    const { head, operator, label, frame, notes } = part.mode
    lines.push(`  head: ${head || '(none)'}${operator ? `  operator: ${operator}` : ''}${label ? `  label: ${label}` : ''}${frame ? `  frame: ${frame}` : ''}`)
    for (const [name, value] of Object.entries(notes)) lines.push(`  ${name}: ${oneLine(value)}`)
  }
  if (part.scene) {
    const { holders, anchor, beside } = part.scene
    lines.push(`  holders: ${holders.join(' › ') || '(top)'}  anchor: ${anchor ? `#>${anchor}` : '(none)'}`)
    if (beside.length) lines.push(`  beside: ${beside.join(', ')}`)
  }
  if (part.refs) for (const ref of part.refs) lines.push(`  ${ref.text}${ref.part ? ` → ${ref.part}` : ''}  line ${ref.line}`)
  return lines
}

/** A compiled part as a Spw card (canonical/spw-card.ts), the form a host or agent can keep, diff or read again. */
export function partCard(part: CompiledPart): string {
  const parts: SpwCardPart[] = [facet.atom('key', part.key), facet.atom('kind', part.kind), facet.atom('line', part.line)]
  if (part.parts) parts.push(facet.list('parts', part.parts.map((p) => p.key)))
  if (part.reading === 'body' && part.value !== undefined) parts.push(facet.raw('value', writePartValue(part.value)), facet.str('hash', part.hash))
  if (part.mode) {
    const { head, operator, label, frame, notes } = part.mode
    parts.push(facet.raw('head', head ? `\`${head}\`` : '_'))
    if (operator) parts.push(facet.raw('operator', `\`${operator}\``))
    if (label) parts.push(facet.str('label', label))
    if (frame) parts.push(facet.raw('frame', `\`${frame}\``))
    const written = Object.entries(notes)
    if (written.length) parts.push(facet.group('notes', written.map(([name, value]) => facet.raw(name.slice(2), writePartValue(value)))))
  }
  if (part.scene) {
    parts.push(facet.list('holders', part.scene.holders), facet.atom('anchor', part.scene.anchor ? `#>${part.scene.anchor}` : '_'), facet.list('beside', part.scene.beside))
  }
  // A reference is Spw already, so it is written as it was; one this surface answers is followed by @ the part's key.
  if (part.refs) parts.push(facet.raw('refs', `#[${part.refs.map((ref) => ` ${ref.text}${ref.part ? ` @${ref.part}` : ''}`).join(' ;')} ]`))
  return formatSpwCard(part.selector, parts)
}

export async function runSpwPartCli(args: string[]): Promise<void> {
  const split = splitArgs(args)
  const [file, ...selectors] = split.positionals
  if (!file) throw new Error('spw part: name a file, then any selectors (spw part --help)')
  const source = await fs.readFile(file, 'utf8')
  const table = partTable(source, { path: path.relative(process.cwd(), path.resolve(file)) })

  if (selectors.length === 0) {
    const parts = table.parts
    if (split.switches.has('--json')) {
      console.log(formatJsonEnvelope('part', { parts }, { schema: PARTIAL_COMPILE_SCHEMA, file, parts: parts.length, parses: table.parses }))
      return
    }
    meta(`# spw part ${file}  parts=${parts.length}  parses=${table.parses}`)
    console.log(formatTable(['key', 'kind', 'line'], parts.map((p) => [p.key, p.kind, String(p.line)])))
    return
  }

  const compiled = selectors.map((selector) => ({ selector, parts: table.compile(selector) }))
  if (split.switches.has('--spw')) {
    console.log(formatSpwCards(compiled.flatMap(({ parts }) => parts.map(partCard))))
    return
  }
  if (split.switches.has('--json')) {
    console.log(formatJsonEnvelope('part', { selectors: compiled }, { schema: PARTIAL_COMPILE_SCHEMA, file, parses: table.parses }))
    return
  }
  meta(`# spw part ${file}  selectors=${selectors.length}  parses=${table.parses}`)
  for (const { selector, parts } of compiled) {
    if (parts.length === 0) console.log(`${selector}  (no part)`)
    for (const part of parts) console.log(partLines(part).join('\n'))
  }
}
