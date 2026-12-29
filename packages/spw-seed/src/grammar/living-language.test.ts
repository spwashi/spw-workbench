import { describe, expect, it } from 'vitest'
import { fingerprintSource, normalizeToONF, parse, previewAST } from '../index'
import type { CapsuleNode, ExpressionNode, OperationNode, SequenceNode } from '../types'

function expressions(source: string): ExpressionNode[] {
  const result = parse(source, { eventPolicy: 'none' })
  expect(result.errors).toEqual([])
  expect(result.ast?.expression.type).toBe('Sequence')
  return (result.ast!.expression as SequenceNode).expressions
}

describe('living-language parser & lexer upgrades', () => {
  it('parses 4-slot commutative brace order with <concept> first and preserves slotOrder in previewAST', () => {
    const ast = parse('beans<food>(kitchen)[mode]{stew}', { eventPolicy: 'none' }).ast!
    const [expr] = (ast.expression as SequenceNode).expressions
    expect(expr!.capsule?.type).toBe('Capsule')
    expect(expr!.scope?.type).toBe('Scope')
    expect(expr!.frame?.type).toBe('Frame')
    expect(expr!.body?.type).toBe('Body')
    expect(expr!.slotOrder).toEqual(['capsule', 'scope', 'frame', 'body'])
    expect(previewAST(ast)).toBe('beans<food>(kitchen)[mode]{stew}')
  })

  it('keeps medial capsules on their own line (medial_stays_on_line) while preserving same-line relations', () => {
    const multiLine = expressions('one<tag>\ntwo')
    expect(multiLine).toHaveLength(2)
    expect((multiLine[0]!.terms[0] as CapsuleNode).right).toBeUndefined()

    const bindings = expressions('a: 48<hours>\nb: 2')
    expect(bindings).toHaveLength(2)

    const sameLine = expressions('bagel<scent>coffee')
    expect(sameLine).toHaveLength(1)
    expect((sameLine[0]!.terms[0] as CapsuleNode).placement).toBe('medial')
    expect((sameLine[0]!.terms[0] as CapsuleNode).right).toBeDefined()
  })

  it('attaches a trailing <concept> slot after an operation with frame/body ($box[measure]{presence}<measurement>)', () => {
    const [expr] = expressions('$box[measure]{presence}<measurement>')
    expect(expr!.terms[0]?.type).toBe('Operation')
    expect(expr!.capsule?.type).toBe('Capsule')
  })

  it('binds postfix marks after slotted phrases (door[closed]~, door[closed]~!)', () => {
    const ast = parse('door[closed]~', { eventPolicy: 'none' }).ast!
    const [expr] = (ast.expression as SequenceNode).expressions
    expect(expr!.terms).toHaveLength(1)
    const op = expr!.terms[0] as OperationNode
    expect(op.position).toBe('postfix')
    expect(op.operator.value).toBe('~')
    expect(op.frame?.type).toBe('Frame')
    expect(fingerprintSource('door[closed]~', { expression: true }).signature).toBe(
      'Expression=2 Frame=1 Identifier=2 Operation=1 Parameter=1',
    )
    expect(previewAST(ast)).toBe('door[closed]~')
    expect(previewAST(parse('door[closed]~!', { eventPolicy: 'none' }).ast)).toBe('door[closed]~!')
  })

  it('generalizes intrinsic _ operator coupling across operators (?_temperature, %_heat, @_label)', () => {
    const exprs = expressions('?_temperature %_heat ?temperature')
    expect(exprs).toHaveLength(3)
    const first = exprs[0]!.terms[0] as OperationNode
    const second = exprs[1]!.terms[0] as OperationNode
    const third = exprs[2]!.terms[0] as OperationNode

    expect(first.operatorLabel?.value).toBe('_temperature')
    expect(first.coupling).toBe('intrinsic')
    expect(second.operatorLabel?.value).toBe('_heat')
    expect(second.coupling).toBe('intrinsic')
    expect(third.operatorLabel?.value).toBe('temperature')
    expect(third.coupling).toBe('referential')

    const onf = normalizeToONF(first)
    expect(onf.frames.couplingMode).toBe('intrinsic')
  })

  it('parses earcon settings with signed dB and unit-suffixed durations cleanly', () => {
    const res = parse('^ear{ =voice[modal] %level[-30] %pulse[280ms] }', { eventPolicy: 'none' })
    expect(res.errors).toEqual([])
    expect(res.warnings).toEqual([])
  })

  it('keeps noun slots, unit capsules, and postfix marks bound to each arm in connector chains and equations', () => {
    const eq = expressions('delta: pulse[t] - draw[t] + +13<wk>')
    expect(eq).toHaveLength(1)
    expect(previewAST(parse('delta: pulse[t] - draw[t] + +13<wk>', { eventPolicy: 'none' }).ast)).toBe(
      'delta: pulse[t] - draw[t] + +13<wk>',
    )

    const band = expressions('cap_band: 1_090_000..1_900_000<usd>')
    expect(band).toHaveLength(1)
    expect(previewAST(parse('cap_band: 1_090_000..1_900_000<usd>', { eventPolicy: 'none' }).ast)).toBe(
      'cap_band: 1_090_000 .. 1_900_000<usd>',
    )

    const rateBand = expressions('pulse: 117<usd/wk>..130<usd/wk>')
    expect(rateBand).toHaveLength(1)
    expect(previewAST(parse('pulse: 117<usd/wk>..130<usd/wk>', { eventPolicy: 'none' }).ast)).toBe(
      'pulse: 117<usd / wk> .. 130<usd / wk>',
    )

    const pct = expressions('share: 55%..86% , sum: 50% + 20% - 13%')
    expect(pct).toHaveLength(2)
    expect(previewAST(parse('55%..86%', { eventPolicy: 'none' }).ast)).toBe('55% .. 86%')
    expect(previewAST(parse('50% + 20% - 13%', { eventPolicy: 'none' }).ast)).toBe('50% + 20% - 13%')

    const pipeline = expressions(
      'pipeline: seed_forge[15<min>] ~> worker[allowlist, coarsen(13<wk>)] ~> glassbox_folio[0<req>, 13<yr>]',
    )
    expect(pipeline).toHaveLength(1)

    const bridge = expressions('membrane: household <-> practitioner <-> worker_projected_spw <-> business_owner')
    expect(bridge).toHaveLength(1)

    const fnSum = expressions('total: f(x) + g(y) - sum[i=1..n]{ x_i }')
    expect(fnSum).toHaveLength(1)
    expect(previewAST(parse('f(x) + g(y)', { eventPolicy: 'none' }).ast)).toBe('f(x) + g(y)')

    const postChain = expressions('door~ ~> latch! <-> port%[count]')
    expect(postChain).toHaveLength(1)
    expect(previewAST(parse('door~ ~> latch! <-> port%[count]', { eventPolicy: 'none' }).ast)).toBe(
      'door~ ~> latch! <-> port%[count]',
    )
  })
})
