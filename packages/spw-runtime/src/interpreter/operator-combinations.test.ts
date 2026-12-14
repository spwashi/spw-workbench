import { describe, expect, it } from 'vitest'
import { $register, inspectForm, parse } from '@spwashi/spw-seed'
import { interpretSeed } from './interpreter'
import { runSpw } from '../pipeline/run-spw'

function run(source: string) {
  const parsed = parse(source)
  expect(parsed.completeness.complete).toBe(true)
  return interpretSeed(parsed.ast!)
}

function focusWrites(result: ReturnType<typeof interpretSeed>): number {
  return result.registers.entries[result.registers.focusKey]?.meta.writes ?? 0
}

describe('compositional form quotation ($[form] + .[path])', () => {
  it('quotes an assignment without executing register writes in both inspectForm and interpretSeed', () => {
    const source = '$[form]{=rain{1}}'
    expect(inspectForm(source)).toMatchObject({ quoted: true, form: { sigil: '=' } })

    const runtime = run(source)
    expect(focusWrites(runtime)).toBe(0)
    expect(runtime.value).toMatchObject({ sigil: '=', reg: 'config', label: 'rain', word: 'rain' })

    const pipeline = runSpw(source)
    expect(pipeline.success).toBe(true)
    if (pipeline.success) {
      expect(pipeline.runtime.registers.entries[pipeline.runtime.registers.focusKey]?.meta.writes).toBe(0)
    }
  })

  it.each([
    'maya@cut[rough]{?remember{rain}}(friday)<reel>',
    'maya@<reel>{remember{rain}?}(friday)[rough]',
  ])('agrees with inspectForm across canonical and structural selectors on %s', form => {
    const selectors = [
      'observer',
      'left',
      'mode',
      'frame',
      'scene',
      'scope',
      'concept',
      'capsule',
      'body.word',
      'body.name',
      'body.mark',
      'body.operator',
      'body.fixity',
      'body.body.word',
    ]
    for (const sel of selectors) {
      const query = `.[${sel}]{$[form]{${form}}}`
      const staticRead = inspectForm(query)
      expect(staticRead).toHaveProperty('selection')
      if (!('selection' in staticRead)) continue
      const runtimeRead = run(query)
      expect(runtimeRead.value, query).toBe(staticRead.selection?.value)
      expect(focusWrites(runtimeRead)).toBe(0)
    }
  })

  it.each([
    ['maya@cut(friday){rain}', 'scene.word', 'friday'],
    ['maya@cut( ?remember{rain} ){sun}', 'scene', '( ?remember{rain} )'],
    ['maya@cut(rain; sun){moon}', 'scope', '(rain; sun)'],
    ['?(false){=rain{1}}', 'scene.word', 'false'],
    ['?remember(dawn){rain}', 'scope.name', 'dawn'],
    ['maya@cut(?remember{rain}){sun}', 'scene.body.word', 'rain'],
    ['maya@cut(=rain{1}){moon}', 'scope.mark', '='],
    ['remember{rain}?', 'subject.word', 'remember'],
    ['remember{rain}?', '"args.0.frames.value"', 'remember'],
  ])('reads %s through %s without running the interior', (form, path, expected) => {
    const query = `.[${path}]{$[form]{${form}}}`
    expect(inspectForm(query)).toMatchObject({ status: 'read', selection: { value: expected } })
    const result = run(query)
    expect(result.value).toBe(expected)
    expect(focusWrites(result)).toBe(0)
  })

  it('keeps a raw argument tree alongside one chain of quoted subjects', () => {
    const result = run('$[form]{' + '~!'.repeat(10) + 'rain}')
    expect(result.value).toMatchObject({ mark: '~', subject: { mark: '!' }, args: [{ sigil: '!' }] })
    expect(JSON.stringify(result.value).match(/"quotation":/g)).toHaveLength(20)
    expect(focusWrites(result)).toBe(0)
  })

  it('declines ambiguous scenes and malformed array indices', () => {
    const query = '.[scene.word]{$[form]{maya@cut(rain; sun){moon}}}'
    expect(inspectForm(query)).toMatchObject({ status: 'ambiguous', roots: [{}, {}] })
    expect(run(query).value).toBeUndefined()
    for (const path of ['args.0junk.frames.value', 'args..0.frames.value']) {
      expect(run(`.["${path}"]{$[form]{remember{rain}?}}`).value).toBeUndefined()
    }
  })

  it('refuses silent first-item selection on ambiguous multi-expression bodies in runtime too', () => {
    const query = '.[body.word]{$[form]{maya@cut{rain; sun}}}'
    expect(inspectForm(query)).toMatchObject({ status: 'ambiguous' })
    expect(run(query).value).toBeUndefined()
  })
})

describe('perspective observation and metadata preservation', () => {
  it.each([
    'maya@[picture]{rain}(friday)<cut>',
    'maya@cut(friday)<cut>{rain}[picture]',
    'maya@{rain}',
    'maya@cut{rain}',
  ])('observes just the body in %s', source => {
    const result = run(source)
    expect(result.value).toMatchObject({ observer: 'maya', value: 'rain' })
    expect(result.registers.entries[$register`@`]?.meta.writes).toBe(1)
  })

  it('executes only the body and preserves valence, act label, and couplingMode in register metadata', () => {
    const result = run('boon maya@cut[=other{0}]{=rain{1}}(=outside{2})<cut>')
    expect(result.value).toMatchObject({ observer: 'maya', value: '1' })
    expect(focusWrites(result)).toBe(1)
    expect(result.valueProjection?.omissions[0]?.attachments.map(a => a.kind)).toEqual(['frame', 'scope', 'capsule'])

    const atMeta = result.registers.entries[$register`@`]?.meta
    expect(atMeta?.valence).toEqual(['boon'])
    expect(atMeta?.semanticFrames).toMatchObject({
      value: 'maya',
      label: 'cut',
      couplingMode: 'referential',
    })
  })
})

describe('non-commutative staged operator combinations (~, !, *, ?, %, $)', () => {
  it('distinguishes ~! (hold an action unwritten) from !~ (actualize a primed potential now)', () => {
    const held = run('~!{=rain{1}}')
    expect(focusWrites(held)).toBe(0)
    expect(held.value).toEqual({ deferred: '1' })

    const actualized = run('!~{=rain{1}}')
    expect(focusWrites(actualized)).toBe(1)
    expect(actualized.value).toBe('1')

    const postfixActualized = run('{=rain{1}}~!')
    expect(focusWrites(postfixActualized)).toBe(1)
    expect(postfixActualized.value).toBe('1')
  })

  it('distinguishes ~* (defer a commit: 0 writes) from *~ (commit an actualized promise: writes now)', () => {
    const deferredCommit = run('~*{=rain{1}}')
    expect(focusWrites(deferredCommit)).toBe(0)
    expect(deferredCommit.value).toEqual({ deferred: '1' })

    const eagerCommit = run('*~{=rain{1}}')
    expect(focusWrites(eagerCommit)).toBe(2)
    expect(eagerCommit.value).toBe('1')
  })

  it('unwraps nested deferrals one layer per ! (!~x, x~!, !~~x, !!~~x)', () => {
    expect(run('!~x').value).toBe('x')
    expect(run('x~!').value).toBe('x')
    expect(run('!~~x').value).toEqual({ deferred: 'x' })
    expect(run('!!~~x').value).toBe('x')
  })

  it('evaluates ? branches lazily so false conditions suppress side effects', () => {
    const skipped = run('?(false){=rain{1}}')
    expect(skipped.value).toBeNull()
    expect(focusWrites(skipped)).toBe(0)

    const taken = run('?(true){=rain{1}}')
    expect(taken.value).toBe('1')
    expect(focusWrites(taken)).toBe(1)
  })

  it('composes %$ to measure store write activity distinctly from % value magnitude', () => {
    const afterEmptyWrite = run('=rain{}; %; %$')
    expect(afterEmptyWrite.value).toEqual([null, 0, 1])
  })
})

describe('flow, demand and explicit inputs', () => {
  it.each([
    ['=x{1} -> ~!', { deferred: '1' }, 0],
    ['=x{1} -> !~', '1', 1],
    ['=x{1} -> ~ -> !', '1', 1],
    ['=x{1} -> ~ -> *', '1', 2],
    ['=x{1} -> !{sun}', 'sun', 1],
    ['=x{1} -> ~{=y{_}}', { deferred: '1' }, 0],
    ['=x{1} -> ~{=y{_}} -> !', '1', 2],
    ['=x{} -> !{_ .. _}', [null, null], 1],
    ['=x{1} -> !{_ .. _}', ['1', '1'], 1],
    ['=x{1} -> ?{!{_ .. _}}', ['1', '1'], 1],
    ['=x{1} -> ?(false){_} | sun', 'sun', 0],
    ['rain -> !{_ .. !{sun -> !{_}} .. _}', [['rain', 'sun'], 'rain'], 0],
    ['rain -> !{_ -> ~{_}} -> !', 'rain', 0],
    ['rain -> maya@cut[rough]{_} -> .[value]', 'rain', 0],
    ['maya@cut{rain} -> .[observer]', 'maya', 0],
    ['maya@cut{rain} -> .[constructor]', undefined, 0],
    ['true -> ?{=x{1}} | =y{2}', '1', 1],
    ['false -> ?{=x{1}} | =y{2}', '2', 1],
    ['false | false | =x{1} | =y{2}', '1', 1],
    ['rain | =x{1}', 'rain', 0],
    ['~{=x{1}} | ~{=y{2}} -> !', '1', 1],
  ] as const)('%s', (source, value, writes) => {
    const result = run(source)
    expect(result.value).toEqual(value)
    expect(focusWrites(result)).toBe(writes)
  })

  it('keeps quoted and outer holes apart', () => {
    expect(run('rain -> !{_ .. $[form]{_}}').value).toMatchObject(['rain', { reg: 'hole' }])
  })

  it('forces one layer at a time through a long alternating chain', () => {
    const result = run('!~'.repeat(16) + '{=rain{1}}')
    expect(result.value).toBe('1')
    expect(focusWrites(result)).toBe(1)
  })

  it.each([
    ['maya@cut[rough]{?remember{rain}} -> $[form] -> .[body.word]', 'remember'],
    ['$[form]{?remember{rain}} -> .[word]', 'remember'],
    ['=rain{1} -> $[form] -> .[word]', 'rain'],
    ['=rain{1} -> ~ -> ! -> $[form] -> .[left.right.mark]', '~'],
    ['=rain{1} -> ~ -> ! -> $[form] -> .[left.left.word]', 'rain'],
    ['=rain{1} -> ~ -> ! -> $[form] -> .[mark]', '->'],
    ['.[right.word]{$[form]{rain | sun}}', 'sun'],
  ])('reads %s without dispatching its quoted stages', (source, word) => {
    const read = inspectForm(source)
    if (!('selection' in read) || !read.selection?.span) throw Error(read.status)
    expect(read.selection.value).toBe(word)
    const { start, end } = read.selection.span
    expect(source.slice(start.offset, end.offset)).toBe(word)
    const result = run(source)
    expect(result.value).toBe(word)
    expect(focusWrites(result)).toBe(0)
  })
})
