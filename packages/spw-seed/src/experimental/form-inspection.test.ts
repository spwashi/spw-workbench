import { describe, expect, it } from 'vitest'
import { inspectForm } from './form-inspection'
import { parse } from '../parser'
import { previewAST } from '../instrumentation/preview'
import { produceNormalizedSourceProducts, SOURCE_NORMALIZE_PRODUCT } from '../source-normalization'

function reading(source: string) {
  const answer = inspectForm(source)
  if (!('form' in answer)) throw Error(answer.status)
  return answer
}

describe('asking about a form with canonical linguistic roles', () => {
  it.each([
    ['?remember{rain}', 'label', 'prefix'],
    ['remember{rain}?', 'subject', 'postfix'],
  ])('follows word/name, mark/operator, and fixity in %s', (form, role, fixity) => {
    for (const key of ['word', 'name']) {
      const source = '.[' + key + ']{$[form]{' + form + '}}'
      const answer = reading(source)
      expect(answer.bindings[0]?.word?.role).toBe(role)
      expect(answer.selection?.value).toBe('remember')
      const span = answer.selection!.span!
      expect(source.slice(span.start.offset, span.end.offset)).toBe('remember')
    }
    expect(reading('.[mark]{$[form]{' + form + '}}').selection?.value).toBe('?')
    expect(reading('.[operator]{$[form]{' + form + '}}').selection?.value).toBe('?')
    expect(reading('.[fixity]{$[form]{' + form + '}}').selection?.value).toBe(fixity)
  })

  it('follows word and inner subject marks across multi-operator chains (~!remember vs remember~!)', () => {
    expect(reading('.[word]{$[form]{~!remember{rain}}}').selection?.value).toBe('remember')
    expect(reading('.[mark]{$[form]{~!remember{rain}}}').selection?.value).toBe('~')
    expect(reading('.[subject.mark]{$[form]{~!remember{rain}}}').selection?.value).toBe('!')
    expect(reading('.[subject.label]{$[form]{~!remember{rain}}}').selection?.value).toBe('remember')

    expect(reading('.[word]{$[form]{remember{rain}~!}}').selection?.value).toBe('remember')
    expect(reading('.[mark]{$[form]{remember{rain}~!}}').selection?.value).toBe('!')
    expect(reading('.[fixity]{$[form]{remember{rain}~!}}').selection?.value).toBe('postfix')
    expect(reading('.[subject.mark]{$[form]{remember{rain}~!}}').selection?.value).toBe('~')
  })

  it('distinguishes a role from a word and can address ONF fields directly', () => {
    expect(reading('.[path: frames.label]{$[form]{?remember{rain}}}').selection?.value).toBe('remember')
    expect(reading('.[frames.label]{$[form]{remember{rain}?}}').status).toBe('missing')
    expect(reading('.[path: "args.0.frames.value"]{$[form]{remember{rain}?}}').selection?.value).toBe('remember')
    expect(reading('.[constructor]{$[form]{?remember{rain}}}').status).toBe('missing')
  })

  it('unwraps only one quotation and leaves evaluation absent', () => {
    expect(reading('$[form]{$[form]{=rain{1}}}').form.sigil).toBe('$')
    const result = reading('$[form]{=rain{1}}')
    expect(result.form.sigil).toBe('=')
    expect(result).not.toHaveProperty('traces')
    expect(result).not.toHaveProperty('value')
    expect(reading('?{=rain{1}}').form.sigil).toBe('?')
    expect(reading('$[other]{=rain{1}}').quoted).toBe(false)
    expect(reading('$[form]{remember{rain}}').projection.omissions[0]?.attachments[0]?.kind).toBe('body')
  })

  it('retains the order of perspective and inquiry', () => {
    const marks = (source: string) => reading(source).bindings.map(b => b.sigil).filter(s => s !== '_')
    expect(marks('@{?remember{rain}}')).toEqual(['@', '?'])
    expect(marks('?{@{remember{rain}}}')).toEqual(['?', '@'])
  })

  it('declines ambiguous roots, duplicate same-line slots, malformed selectors, prepared offsets and incomplete forms', () => {
    expect(inspectForm('$[form]{a; b}')).toMatchObject({ status: 'ambiguous', roots: [{}, {}] })
    expect(inspectForm('.[mode]{$[form]{maya@cut[rough]{rain} [extra]}}')).toMatchObject({ status: 'ambiguous', roots: [{}, {}] })
    expect(inspectForm('.[a,b]{$[form]{rain}}').status).toBe('invalid-selector')
    expect(inspectForm('outer{open').status).toBe('incomplete')
    expect(inspectForm('#:dialect Spw.l\r\npantry{\r\n rice,   oats\r\n}').status).toBe('unmapped')
  })
})

function permutations(items: string[]): string[][] {
  return !items.length ? [[]] : items.flatMap(item =>
    permutations(items.filter(other => other !== item)).map(rest => [item, ...rest]))
}

describe('a tight perspective with canonical slot aliases', () => {
  const slots = { frame: '[soft]', scope: '(dawn)', capsule: '<sky>', body: '{rain}' }
  for (const label of ['', 'cut']) {
    it('preserves all 24 slot orders for maya@' + label, () => {
      for (const order of permutations(Object.keys(slots))) {
        const source = 'maya@' + label + order.map(key => slots[key as keyof typeof slots]).join('')
        const parsed = parse(source)
        expect(parsed.completeness.complete).toBe(true)
        expect(parsed.ast?.expression).toMatchObject({ expressions: [{ terms: [{
          type: 'Operation', observer: { token: { value: 'maya' } }, operator: { value: '@' },
          body: { type: 'Body' }, slotOrder: order,
        }] }] })
        expect(previewAST(parsed.ast)).toBe(source)
        const { form } = reading(source)
        expect(form.frames.observer).toBe('maya')
        expect(form.frames.label).toBe(label || undefined)
        expect(form.frames.perspective?.attachments.map(slot => slot.kind)).toEqual(order)
      }
    })
  }

  it('joins a slot at the closing line of a multiline body', () => {
    const frame = (gap: string) => inspectForm('.[mode]{$[form]{maya@cut{\n rain\n}' + gap + '[soft]}}')
    expect(frame('')).toMatchObject({ selection: { value: '[soft]' } })
    expect(frame('\n')).toMatchObject({ status: 'ambiguous' })
  })

  it('follows canonical and structural roles through the written body independently of order and fixity', () => {
    for (const text of ['maya@cut[soft]{?remember{rain}}(dawn)<sky>', 'maya@<sky>{remember{rain}?}(dawn)[soft]']) {
      const ask = (role: string) => reading('.[' + role + ']{$[form]{' + text + '}}').selection?.value
      expect(ask('observer')).toBe('maya')
      expect(ask('left')).toBe('maya')
      expect(ask('mode')).toBe('[soft]')
      expect(ask('frame')).toBe('[soft]')
      expect(ask('scene')).toBe('(dawn)')
      expect(ask('scope')).toBe('(dawn)')
      expect(ask('concept')).toBe('<sky>')
      expect(ask('capsule')).toBe('<sky>')
      expect(ask('body.word')).toBe('remember')
      expect(ask('body.name')).toBe('remember')
      expect(ask('body.mark')).toBe('?')
      expect(ask('body.operator')).toBe('?')
      expect(ask('body.body.word')).toBe('rain')
    }
    const result = inspectForm('.[body.word]{$[form]{maya@cut{rain; sun}}}')
    expect(result).toMatchObject({ status: 'ambiguous', roots: [{}, {}] })
  })

  it('maps the observer, label and nested body to their written locations', () => {
    const source = 'editor@cut[rough]{pacing ~> sound}<reel>'
    for (const [path, value] of [['frames.observer', 'editor'], ['frames.label', 'cut']]) {
      const query = '.[' + path + ']{$[form]{' + source + '}}'
      const hit = reading(query).selection!
      expect(hit.value).toBe(value)
      expect(query.slice(hit.span!.start.offset, hit.span!.end.offset)).toBe(value)
    }
    const product = produceNormalizedSourceProducts(source, { occurrences: true, at: 0 }).at(-1)
    if (product?.product !== SOURCE_NORMALIZE_PRODUCT) throw Error('missing normalization')
    expect(product.data.focus).toMatchObject({ status: 'mapped', onf: [{ path: [0] }] })
    expect(product.data.occurrences?.filter(row => row.node === 'Reference')).toHaveLength(0)
  })

  it.each(['maya @cut[soft]', 'maya@cut [soft]', 'maya@cut', 'user@example.com', 'maya@ref/path'])(
    'does not promote %s to an observation', source => {
      expect(parse(source).ast?.expression).toMatchObject({ expressions: [{}, {}] })
    })
})
