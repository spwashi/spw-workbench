import { facet, formatSpwCard, inspectForm, type FormInspection, type Span } from '@spwashi/spw-seed'
import { formatJsonEnvelope } from './envelope'
import { setExitCode } from './exit'
import { loadSourceInput } from './inspect-source'

function range(span: Span) {
  return `[${span.start.offset},${span.end.offset})`
}

export function formatFormInspection(result: FormInspection, spw = false): string {
  const lines: string[] = []
  if ('form' in result) {
    if (result.selection) {
      const { path, value, span } = result.selection
      lines.push(`${path} → ${result.status === 'missing' ? 'missing' : JSON.stringify(value)}${span ? ' ' + range(span) : ''}`)
    }
    for (const binding of result.bindings) {
      const { path, sigil, word, span } = binding
      const role = word ? ` ${word.role} ${word.text}` : ''
      lines.push(`${path.join('.') || 'root'}  ${sigil}${role} ${range(word?.span ?? span)}`)
    }
    for (const omission of result.projection.omissions) {
      for (const slot of omission.attachments) lines.push(`unevaluated ${slot.kind} ${range(slot.source)}`)
    }
    if (!lines.length) lines.push(`${result.form.sigil} ${result.form.frames.reg} ${range(result.source)}`)
  } else if ('roots' in result) {
    lines.push(`Choose one expression from ${result.roots.length} roots.`, ...result.roots.map(range))
  }
  if (spw) return formatSpwCard('form', [
    facet.atom('status', result.status),
    facet.atom('evaluated', false),
    ...lines.map((line, index) => facet.str('reading-' + index, line)),
  ])
  return [`form · ${result.status} · UTF-16 · no evaluation`, ...lines].join('\n')
}

export async function runFormInspection(
  input: { file: string; source?: string }, options: { json: boolean; showSpw: boolean },
) {
  const { file, source } = await loadSourceInput(input.file, input.source)
  const result = inspectForm(source)
  if (!('form' in result)) setExitCode('source')
  console.log(options.json
    ? formatJsonEnvelope('inspect.form', { file, evaluated: false, offsetUnit: 'utf16', ...result })
    : formatFormInspection(result, options.showSpw))
}
