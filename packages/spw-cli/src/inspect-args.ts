import {
  PARSE_EVENT_POLICIES,
  SOURCE_PRODUCT_DEPTHS,
  type ParseEventPolicy,
} from '@spwashi/spw-seed'

const SOURCE_INSPECTION_DEPTHS = [...SOURCE_PRODUCT_DEPTHS, 'normalize'] as const
export type SourceInspectionDepth = (typeof SOURCE_INSPECTION_DEPTHS)[number]

export type InspectMode =
  | 'cache'
  | 'bank'
  | 'medium'
  | 'session'
  | 'memory'
  | 'static'
  | 'corpus'
  | 'compose'
  | 'source'
  | 'form'
  | 'spacing'
  | 'kinematics'
  | 'particles'
  | 'help'

export interface InspectArgs {
  mode: InspectMode
  targets: string[]
  json: boolean
  ndjson: boolean
  quiet: boolean
  help: boolean
  stdin: boolean
  text?: string
  channel: string
  dialect?: string
  beats: number
  recompute: boolean
  showSpw: boolean
  limit: number
  events: ParseEventPolicy
  through: SourceInspectionDepth
  at?: number
  requireStructure: boolean
}

const INSPECT_MODES = new Set<InspectMode>([
  'cache',
  'bank',
  'medium',
  'session',
  'memory',
  'static',
  'corpus',
  'compose',
  'source',
  'form',
  'spacing',
  'kinematics',
  'particles',
  'help',
])

interface ExplicitHandles {
  through: boolean
  events: boolean
  sample: boolean
}

export function parseInspectArgs(argv: readonly string[]): InspectArgs {
  const raw = argv[0] === 'inspect' ? argv.slice(1) : argv
  const parsed: InspectArgs = {
    mode: 'help',
    targets: [],
    json: false,
    ndjson: false,
    quiet: false,
    help: false,
    stdin: false,
    channel: 'trial',
    beats: 0,
    recompute: false,
    showSpw: false,
    limit: 24,
    events: 'diagnostics',
    through: 'structure',
    requireStructure: false,
  }
  const explicit: ExplicitHandles = { through: false, events: false, sample: false }

  for (let i = 0; i < raw.length; i++) {
    const argument = raw[i]!
    if (argument === '--help' || argument === '-h') {
      parsed.help = true
      continue
    }
    if (argument === '--json') {
      parsed.json = true
      continue
    }
    if (argument === '--ndjson') {
      parsed.ndjson = true
      continue
    }
    if (argument === '--quiet' || argument === '-q') {
      parsed.quiet = true
      continue
    }
    if (argument === '--spw') {
      parsed.showSpw = true
      continue
    }
    if (argument === '--stdin') {
      parsed.stdin = true
      continue
    }
    if (argument === '--require-structure') {
      parsed.requireStructure = true
      continue
    }
    if (argument === '--at' || argument.startsWith('--at=')) {
      const rawOffset = argument === '--at' ? raw[++i] : argument.slice('--at='.length)
      const at = Number(rawOffset)
      if (!rawOffset || !/^\d+$/.test(rawOffset) || !Number.isSafeInteger(at)) {
        throw new Error('spw inspect: --at must be a non-negative UTF-16 offset')
      }
      parsed.at = at
      continue
    }
    if (argument === '--text') {
      const value = raw[i + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new Error('spw inspect: --text requires source text')
      }
      parsed.text = value
      i++
      continue
    }
    if (argument.startsWith('--text=')) {
      parsed.text = argument.slice('--text='.length)
      continue
    }
    if (argument === '--recompute') {
      parsed.recompute = true
      continue
    }
    if (argument === '--channel') {
      parsed.channel = raw[++i] ?? 'trial'
      continue
    }
    if (argument.startsWith('--channel=')) {
      parsed.channel = argument.slice('--channel='.length) || 'trial'
      continue
    }
    if (argument === '--dialect') {
      parsed.dialect = raw[++i]
      continue
    }
    if (argument.startsWith('--dialect=')) {
      parsed.dialect = argument.slice('--dialect='.length)
      continue
    }
    if (argument === '--beats') {
      parsed.beats = readNonNegativeInteger(raw[++i], '--beats', 0)
      continue
    }
    if (argument.startsWith('--beats=')) {
      parsed.beats = readNonNegativeInteger(argument.slice('--beats='.length), '--beats', 0)
      continue
    }
    if (argument === '--sample') {
      parsed.limit = readPositiveInteger(raw[++i], '--sample')
      explicit.sample = true
      continue
    }
    if (argument.startsWith('--sample=')) {
      parsed.limit = readPositiveInteger(argument.slice('--sample='.length), '--sample')
      explicit.sample = true
      continue
    }
    if (argument === '--limit' || argument === '-n') {
      parsed.limit = readPositiveInteger(raw[++i], argument)
      continue
    }
    if (argument.startsWith('--limit=')) {
      parsed.limit = readPositiveInteger(argument.slice('--limit='.length), '--limit')
      continue
    }
    if (argument === '--events' || argument === '--event-policy') {
      parsed.events = readEventPolicy(raw[++i])
      explicit.events = true
      continue
    }
    if (argument.startsWith('--events=')) {
      parsed.events = readEventPolicy(argument.slice('--events='.length))
      explicit.events = true
      continue
    }
    if (argument.startsWith('--event-policy=')) {
      parsed.events = readEventPolicy(argument.slice('--event-policy='.length))
      explicit.events = true
      continue
    }
    if (argument === '--through' || argument === '--product') {
      parsed.through = readSourceDepth(raw[++i])
      explicit.through = true
      continue
    }
    if (argument.startsWith('--through=')) {
      parsed.through = readSourceDepth(argument.slice('--through='.length))
      explicit.through = true
      continue
    }
    if (argument.startsWith('--product=')) {
      parsed.through = readSourceDepth(argument.slice('--product='.length))
      explicit.through = true
      continue
    }
    if (
      !argument.startsWith('-')
      && (INSPECT_MODES.has(argument as InspectMode) || argument === 'scene' || argument === 'lattice')
      && parsed.mode === 'help'
      && parsed.targets.length === 0
    ) {
      parsed.mode =
        argument === 'scene'
          ? 'kinematics'
          : argument === 'lattice'
            ? 'particles'
            : (argument as InspectMode)
      continue
    }
    if (!argument.startsWith('-')) {
      parsed.targets.push(argument)
      continue
    }
    throw new Error(`spw inspect: unknown flag ${argument}`)
  }

  if (parsed.mode === 'help' && parsed.targets.length > 0 && !parsed.help) {
    parsed.mode = 'static'
  }
  validateProjection(parsed)
  validateHandleModes(parsed.mode, explicit)
  if (parsed.requireStructure && (parsed.mode !== 'source' || parsed.through === 'tokens')) {
    throw new Error('spw inspect: --require-structure needs source inspection through structure, trace, or normalize')
  }
  if (parsed.at !== undefined && (parsed.mode !== 'source' || parsed.through !== 'normalize')) {
    throw new Error('spw inspect: --at needs inspect source --through normalize')
  }
  validateInputMode(parsed)
  return parsed
}

function readEventPolicy(raw: string | undefined): ParseEventPolicy {
  if (!raw || !PARSE_EVENT_POLICIES.includes(raw as ParseEventPolicy)) {
    throw new Error('spw inspect: --events must be none|diagnostics|trace (--event-policy is an alias)')
  }
  return raw as ParseEventPolicy
}

function readSourceDepth(raw: string | undefined): SourceInspectionDepth {
  if (!raw || !SOURCE_INSPECTION_DEPTHS.includes(raw as SourceInspectionDepth)) {
    throw new Error(`spw inspect: --through must be ${SOURCE_INSPECTION_DEPTHS.join('|')} (--product is an alias)`)
  }
  return raw as SourceInspectionDepth
}

function readPositiveInteger(raw: string | undefined, flag: string): number {
  const value = Number(raw)
  if (!raw || !Number.isInteger(value) || value < 1) {
    throw new Error(`spw inspect: ${flag} must be a positive integer`)
  }
  return value
}

function readNonNegativeInteger(raw: string | undefined, flag: string, fallback: number): number {
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`spw inspect: ${flag} must be a non-negative integer`)
  }
  return value
}

function validateProjection(parsed: InspectArgs): void {
  if (parsed.ndjson && (parsed.json || parsed.showSpw)) {
    throw new Error('spw inspect: --ndjson cannot be combined with --json or --spw')
  }
  if (parsed.ndjson && parsed.mode !== 'source') {
    throw new Error('spw inspect: --ndjson is currently available for inspect source')
  }
}

function validateHandleModes(mode: InspectMode, explicit: ExplicitHandles): void {
  if (explicit.through && mode !== 'source') {
    throw new Error('spw inspect: --through is available for inspect source')
  }
  if (explicit.events && mode !== 'source' && mode !== 'spacing') {
    throw new Error('spw inspect: --events is available for inspect source or inspect spacing')
  }
  if (explicit.sample && mode !== 'source' && mode !== 'spacing') {
    throw new Error('spw inspect: --sample is available for inspect source or inspect spacing')
  }
}

function validateInputMode(parsed: InspectArgs): void {
  const hasInlineInput = parsed.stdin || parsed.text !== undefined
  if (
    hasInlineInput
    && parsed.mode !== 'form'
    && parsed.mode !== 'source'
    && parsed.mode !== 'spacing'
    && parsed.mode !== 'kinematics'
    && parsed.mode !== 'particles'
  ) {
    throw new Error('spw inspect: --stdin and --text are available for inspect source, form, spacing, kinematics, or particles')
  }
  if (parsed.stdin && parsed.text !== undefined) {
    throw new Error('spw inspect: choose one input: --stdin or --text')
  }
  if (hasInlineInput && parsed.targets.length > 0) {
    throw new Error('spw inspect: choose one input: a file, --stdin, or --text')
  }
}
