/**
 * Parser release builder — `npm run test:parser-release`.
 *
 * Runs the real command (`scripts/release/build-parser-release.ts`) into temp
 * directories with --allow-dirty and holds what it writes to the
 * spw.parser-release/2 contract: manifest digests match the files, parser.js is
 * the default bytes, every stamp names the manifest revision, the full bundle
 * parses, the lite bundle scans, the reader bundle reads a file as the editor does,
 * the workbench bundle runs a program and hashes as node:crypto does, a published day never changes, and
 * prereleases and patches are numbered by their day.
 *
 * node:test rather than vitest on purpose: the bundles are imported by Node's
 * own ESM loader, the way a browser would take them, with no transform between.
 */

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import {
  PARSER_RELEASE_SCHEMA,
  validateReleaseName,
  type ParserBuildStamp,
  type ParserReleaseManifest,
} from './build-parser-release'

const execFileAsync = promisify(execFile)
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const builder = path.join(rootDir, 'scripts/release/build-parser-release.ts')
const RELEASE = '2026.10.13'

interface RunResult {
  code: number
  stdout: string
  stderr: string
}

async function runBuilder(args: string[]): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, ['--import', 'tsx', builder, ...args], {
      cwd: rootDir,
    })
    return { code: 0, stdout, stderr }
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string }
    return { code: failure.code ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' }
  }
}

async function makeTempRoot(label: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), `spw-parser-release-${label}-`))
}

async function readManifest(releaseDir: string): Promise<ParserReleaseManifest> {
  return JSON.parse(await fs.readFile(path.join(releaseDir, 'manifest.json'), 'utf8')) as ParserReleaseManifest
}

async function importBundle<T>(filePath: string): Promise<T> {
  return (await import(pathToFileURL(filePath).href)) as T
}

async function treeIsDirty(): Promise<boolean> {
  const { stdout } = await execFileAsync('git', ['status', '--porcelain'], { cwd: rootDir })
  return stdout.trim().length > 0
}

describe('release name validation', () => {
  it('accepts calendar days as YYYY.MM.DD', () => {
    assert.equal(validateReleaseName('2026.10.13'), null)
    assert.equal(validateReleaseName('2028.02.29'), null)
  })

  it('rejects other shapes and impossible dates', () => {
    for (const bad of ['2026-10-13', '26.10.13', '2026.1.13', '2026.13.01', '2026.02.30', '2026.10.13.1', '']) {
      assert.notEqual(validateReleaseName(bad), null, bad)
    }
  })
})

describe('bundle:parser --allow-dirty into a temp directory', () => {
  let outRoot = ''
  let releaseDir = ''
  let manifest: ParserReleaseManifest

  before(async () => {
    outRoot = await makeTempRoot('cut')
    releaseDir = path.join(outRoot, RELEASE)
    const run = await runBuilder(['--release', RELEASE, '--allow-dirty', '--out', outRoot])
    assert.equal(run.code, 0, run.stderr)
    manifest = await readManifest(releaseDir)
  })

  after(async () => {
    if (outRoot) await fs.rm(outRoot, { recursive: true, force: true })
  })

  it('writes the spw.parser-release/2 manifest shape', async () => {
    const rootPackage = JSON.parse(await fs.readFile(path.join(rootDir, 'package.json'), 'utf8'))
    const seedPackage = JSON.parse(await fs.readFile(path.join(rootDir, 'packages/spw-seed/package.json'), 'utf8'))
    assert.equal(manifest.schema, PARSER_RELEASE_SCHEMA)
    assert.equal(manifest.name, RELEASE)
    assert.equal(manifest.kind, 'release')
    assert.equal(manifest.day, RELEASE)
    assert.equal(manifest.pre, undefined)
    assert.equal(manifest.workbench.package, 'spw-workbench')
    assert.equal(manifest.workbench.version, rootPackage.version)
    assert.match(manifest.workbench.revision, /^[0-9a-f]{40}$/)
    assert.equal(manifest.grammar, seedPackage.version)
    assert.deepEqual(manifest.default, { variant: 'full', form: 'min', path: 'parser.js' })
    assert.equal(manifest.dirty, (await treeIsDirty()) ? true : undefined)
    assert.deepEqual(
      manifest.files.map((file) => file.path),
      [
        'full.min.js',
        'full.min.d.ts',
        'full.debug.js',
        'full.debug.d.ts',
        'full.debug.js.map',
        'full.types.d.ts',
        'lite.min.js',
        'lite.min.d.ts',
        'lite.debug.js',
        'lite.debug.d.ts',
        'lite.debug.js.map',
        'lite.types.d.ts',
        'reader.min.js',
        'reader.min.d.ts',
        'reader.debug.js',
        'reader.debug.d.ts',
        'reader.debug.js.map',
        'reader.types.d.ts',
        'workbench.min.js',
        'workbench.min.d.ts',
        'workbench.debug.js',
        'workbench.debug.d.ts',
        'workbench.debug.js.map',
        'workbench.types.d.ts',
        'parser.js',
        'parser.d.ts',
      ],
    )
  })

  it('states bytes, sha256 and integrity that match every file', async () => {
    for (const file of manifest.files) {
      const bytes = await fs.readFile(path.join(releaseDir, file.path))
      assert.equal(file.bytes, bytes.length, `${file.path} bytes`)
      assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'), `${file.path} sha256`)
      assert.equal(
        file.integrity,
        `sha384-${createHash('sha384').update(bytes).digest('base64')}`,
        `${file.path} integrity`,
      )
    }
  })

  it('ships code that renders sound and never sound itself', async () => {
    // The reader exports renderPairSound and wavBytes; a host renders. No audio file is written, listed or inlined.
    const written = (await fs.readdir(releaseDir, { recursive: true })).map(String).sort()
    assert.deepEqual(written, [...manifest.files.map((file) => file.path), 'manifest.json'].sort(), 'everything written is in the manifest')
    for (const name of written) {
      assert.doesNotMatch(name, /\.(wav|wave|aiff?|mp3|ogg|oga|opus|flac|m4a|webm)$/i, `${name} is an audio file`)
      const bytes = await fs.readFile(path.join(releaseDir, name))
      assert.ok(!(bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WAVE'), `${name} is WAV data`)
      assert.doesNotMatch(bytes.toString('latin1'), /data:audio\/|UklGR[A-Za-z0-9+/]{7}QVZF/, `${name} inlines audio`)
    }
  })

  it('makes parser.js the default file byte for byte', async () => {
    const alias = manifest.files.find((file) => file.path === 'parser.js')
    assert.ok(alias && 'alias' in alias)
    assert.equal(alias.alias, 'full.min.js')
    const aliasBytes = await fs.readFile(path.join(releaseDir, 'parser.js'))
    const defaultBytes = await fs.readFile(path.join(releaseDir, 'full.min.js'))
    assert.ok(aliasBytes.equals(defaultBytes))
  })

  it('stamps every script with the manifest revision, release name, variant and form', async () => {
    const scripts = manifest.files.filter((file) => file.path.endsWith('.js'))
    assert.equal(scripts.length, 9)
    for (const file of scripts) {
      const { SPW_PARSER_BUILD: stamp } = await importBundle<{ SPW_PARSER_BUILD: ParserBuildStamp }>(
        path.join(releaseDir, file.path),
      )
      const expected = 'alias' in file ? { variant: 'full', form: 'min' } : { variant: file.variant, form: 'form' in file ? file.form : undefined }
      assert.ok(Object.isFrozen(stamp), `${file.path} stamp frozen`)
      assert.equal(stamp.commit, manifest.workbench.revision.slice(0, 12), `${file.path} commit`)
      assert.ok(manifest.workbench.revision.startsWith(stamp.commit))
      assert.equal(stamp.package, manifest.workbench.package)
      assert.equal(stamp.version, manifest.workbench.version)
      assert.equal(stamp.release, RELEASE)
      assert.equal(stamp.prerelease, undefined)
      assert.equal(stamp.variant, expected.variant, `${file.path} variant`)
      assert.equal(stamp.form, expected.form, `${file.path} form`)
      assert.equal(stamp.dirty, manifest.dirty, `${file.path} dirty`)
    }
  })

  it('full.min.js parses ~door through its exported parse', async () => {
    const full = await importBundle<{
      parse: (source: string) => { success: boolean }
      parseExpression: unknown
    }>(path.join(releaseDir, 'full.min.js'))
    assert.equal(typeof full.parseExpression, 'function')
    assert.equal(full.parse('~door').success, true)
  })

  it('lite exports its scanner and scans door[closed]{hinge, key}', async () => {
    for (const form of ['min', 'debug']) {
      const lite = await importBundle<{
        scan: (source: string) => Array<{ kind: string; value: string; bound?: string }>
        scanGeometry: unknown
        SPW_OPERATORS: readonly string[]
      }>(path.join(releaseDir, `lite.${form}.js`))
      assert.equal(typeof lite.scanGeometry, 'function')
      assert.ok(lite.SPW_OPERATORS.includes('~'))
      const tokens = lite.scan('door[closed]{hinge, key}').filter((token) => token.kind !== 'space')
      assert.deepEqual(
        tokens.map((token) => [token.kind, token.value, token.bound ?? null]),
        [
          ['identifier', 'door', null],
          ['open', '[', 'frame'],
          ['identifier', 'closed', null],
          ['close', ']', 'frame'],
          ['open', '{', 'body'],
          ['identifier', 'hinge', null],
          ['other', ',', null],
          ['identifier', 'key', null],
          ['close', '}', 'body'],
        ],
      )
    }
  })

  it('reader reads a frame the way the editor does: roles, outline, anchors and HTML', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<{
        roles: (text: string) => Array<{ line: number; char: number; length: number; role: string; modifiers: string[] }>
        outline: (text: string) => Array<{ name: string }>
        anchors: (text: string) => Array<{ name: string; line: number; char: number }>
        highlightHtml: (text: string) => string
        parse: (text: string) => { success: boolean }
      }>(path.join(releaseDir, `reader.${form}.js`))
      const text = '#>door\n^["door"]{ hinge: "<oak>" }'
      assert.equal(reader.parse(text).success, true)
      const roles = reader.roles(text)
      assert.ok(roles.some((span) => span.role === 'keyword' && span.line === 1 && span.char === 0), 'the ^ of the frame is a keyword')
      assert.ok(roles.some((span) => span.role === 'operator' && span.modifiers.includes('declaration')), 'an opening bracket is a declaring operator')
      assert.ok(roles.some((span) => span.role === 'string' && span.line === 1), 'the value is a string')
      assert.deepEqual(reader.anchors(text), [{ name: 'door', line: 0, char: 0 }])
      assert.ok(reader.outline(text).length > 0, 'the outline names the frame')
      const html = reader.highlightHtml(text)
      assert.match(html, /<span class="spw-keyword spw-declaration">\^<\/span>/)
      assert.ok(html.includes('&lt;oak&gt;'), 'text inside a span is escaped')
      assert.equal(html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'), text)
    }
  })

  for (const variant of ['reader', 'workbench']) it(variant + ' preserves placement and maps both written references', async () => {
    for (const form of ['min', 'debug']) {
      const api = await importBundle<typeof import('../../packages/spw-seed/src/index')>(
        path.join(releaseDir, `${variant}.${form}.js`),
      )
      assert.equal(api.formatSpw('maya@cut[ rough ]{rain}'), 'maya@cut[rough]{rain}')
      assert.equal(api.formatSpw('remember{rain}?', 'remember{rain} ?'), 'remember{rain}?')
      const query = '.[body.name]{$[form]{maya@cut[soft]{?remember{rain}}}}'
      const answer = api.inspectForm(query)
      assert.ok(answer.status === 'read')
      assert.equal(answer.selection?.value, 'remember')
      assert.equal(answer.selection?.span?.start.offset, query.indexOf('remember'))
      const result = api.produceNormalizedSourceProducts('proof{ @signals, @signals }', { occurrences: true }).at(-1)
      assert.ok(result?.product === api.SOURCE_NORMALIZE_PRODUCT)
      assert.deepEqual(result.data.occurrences?.filter(row => row.node === 'Reference')
        .map(row => [row.span.start.offset, row.onf[0]?.path]), [[7, [1, 0]], [17, [1, 1]]])
    }
  })

  it('reader and workbench keep the selected occurrence through a question fold and undo', async () => {
    const line = '?{remember{remember{rain}}}'
    for (const variant of ['reader', 'workbench']) {
      for (const form of ['min', 'debug']) {
        const { previewQuestionFold, applyQuestionFold } = await importBundle<typeof import('../../packages/spw-lsp/src/reader')>(
          path.join(releaseDir, `${variant}.${form}.js`),
        )
        for (const prefix of ['', line + '\n', '"🫙"\r\n' + line + '\r\n']) {
          const source = prefix + line
          const found = previewQuestionFold(source, 'remember{rain}')
          assert.equal(found.status, prefix ? 'ambiguous' : 'ready')
          const plan = found.status === 'ambiguous'
            ? previewQuestionFold(source, found.choices[1]!)
            : found
          assert.ok(plan.status === 'ready')
          const start = prefix.length + 11
          assert.deepEqual(plan.before.selection, { start, end: start + 14 })
          const next = applyQuestionFold(source, plan)
          assert.ok(next)
          assert.equal(next.source, prefix + '?{remember{?{remember{rain}}}}')
          assert.equal(next.question, start)
          assert.deepEqual(next.selection, { start: start + 2, end: start + 16 })
          assert.deepEqual(applyQuestionFold(next.source, plan, 'undo'), plan.before)
          assert.equal(applyQuestionFold(next.source + ' ', plan, 'undo'), null)
        }
      }
    }
  })

  it('reader exposes bias edges from the bundled parser', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<typeof import('../../packages/spw-lsp/src/reader')>(
        path.join(releaseDir, `reader.${form}.js`),
      )
      const parsed = reader.parse('=bane@reader[depth]{ ~"guide.spw#door" ~"backup.spw" }', { eventPolicy: 'none' })
      assert.equal(parsed.completeness.complete, true)
      const sequence = parsed.ast?.expression
      assert.ok(sequence?.type === 'Sequence')
      const operation = sequence.expressions[0]?.terms[0]
      assert.ok(operation)
      assert.deepEqual(reader.readBias(operation), {
        anchor: { value: 'reader', kind: 'ref' },
        axis: 'depth',
        targets: [
          { value: 'guide.spw#door', kind: 'path', fragment: 'door' },
          { value: 'backup.spw', kind: 'path' },
        ],
        sign: 'inverse',
        valence: ['bane'],
      })
    }
  })

  it('reader reads a line into slots in any order, writes one back whole, and hashes its slots', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<{
        readLine: (text: string) => { order: string[]; whole: boolean; rest: string }
        writeLine: (reading: unknown, change?: { slots?: Record<string, string | null> }) => string
        writeAt: (text: string, path: Array<'a' | 'b' | number>, change: { slots?: Record<string, string | null> }) => string
        slotHash: (text: string, options?: { seed?: string }) => { vector: number[] }
      }>(path.join(releaseDir, `reader.${form}.js`))
      const line = 'beans<food>(kitchen)[mode]{stew}'
      const reading = reader.readLine(line)
      assert.deepEqual(reading.order, ['word', 'concept', 'scene', 'mode', 'body'])
      assert.equal(reader.writeLine(reading), line)
      assert.equal(reader.writeLine(reading, { slots: { scene: 'garden' } }), 'beans<food>(garden)[mode]{stew}')
      assert.equal(reader.readLine('key = value').rest, ' = value')
      assert.equal(reader.writeAt('a@b{x, y}', ['b', 1], { slots: { word: 'z' } }), 'a@b{x, z}')
      assert.equal(reader.slotHash(line, { seed: 's' }).vector.length, 5)
    }
  })

  it('reader lists each fragment of a line, what surrounds it, and the lines one nuance away, each read back', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<{
        readFragments: (line: string) => { fragments: Array<{ name: string; before: string[]; walls: string[]; sides: string[] }>; bonds: Array<{ mark: string; attaches: string[] }> }
        pivotsOf: (line: string, options?: { order?: string[] }) => Array<{ kind: string; line: string; status: string; read: { line: boolean; parser: boolean; spoken: boolean } }>
      }>(path.join(releaseDir, `reader.${form}.js`))
      const read = reader.readFragments('=foo@(<bar>)')
      assert.deepEqual(read.fragments.map((f) => [f.name, f.before, f.walls, f.sides]), [['foo', ['='], [], ['left']], ['bar', [], ['scene', 'concept'], ['right']]])
      assert.deepEqual(read.bonds[0]!.attaches, ['after_left', 'before_right'])
      const side = reader.pivotsOf('=foo@(<bar>)').find((p) => p.kind === 'side')!
      assert.equal(side.line, 'foo=@(<bar>)')
      // Since d14dff40 a mark glued after a completed operand binds as a postfix, so the parser and the spoken reader read the side pivot too (pivots.test.ts).
      assert.deepEqual(side.read, { line: true, parser: true, spoken: true })
      assert.deepEqual(reader.pivotsOf('~foo', { order: ['~', '#', '^'] }).filter((p) => p.kind === 'mark').map((p) => p.line).sort(), ['#foo', '^foo'])
    }
  })

  it('reader says a line in names and gives its braces clicks a page can play', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<{
        spokenLine: (text: string) => { text: string; unread: number; clauses: Array<{ role: string }> }
        unsaid: (line: unknown) => number[]
        scanPairLabels: (text: string) => { pairs: Array<{ label?: string }>; whole: boolean }
        pairSound: (scan: unknown) => { clicks: Array<{ edge: string; label?: string; timbre: number[] }>; start: number[]; stop: number[] }
        renderPairSound: (sound: unknown) => Float32Array
        wavBytes: (samples: Float32Array) => Uint8Array
      }>(path.join(releaseDir, `reader.${form}.js`))
      const said = reader.spokenLine('~garden[care]{seed, water}')
      assert.equal(said.text, 'potential garden, mode care, definition, list of 2: seed, water')
      assert.deepEqual(reader.unsaid(said), [])
      const kept = '^kept[thursday]{_thursday *kept_place{ ~warm[4] } yadsruht_}'
      assert.match(reader.spokenLine(kept).text, /labeled thursday.*end thursday$/)
      const scan = reader.scanPairLabels(kept)
      assert.equal(scan.whole, true)
      const sound = reader.pairSound(scan)
      const labeled = sound.clicks.filter((click) => click.label === 'thursday')
      assert.equal(labeled.length, 2)
      assert.deepEqual(labeled[0].timbre, labeled[1].timbre)
      assert.deepEqual(sound.stop, [...sound.start].reverse())
      const bytes = reader.wavBytes(reader.renderPairSound(sound))
      assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'RIFF')
    }
  })

  it('reader tunes the brace sound from one line of Spw and says which pairs a caret leaves and enters', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<{
        readEarcons: (text: string) => { settings: { pitch: Record<string, number>; rough: number }; problems: unknown[] }
        writeEarcons: (settings: unknown) => string
        scanPairLabels: (text: string) => unknown
        pairMoves: (scan: unknown, from: number, to: number, settings?: unknown) => { left: Array<{ pair: { label?: string } }>; entered: Array<{ pair: { label?: string }; click: { pitch: number } }> }
      }>(path.join(releaseDir, `reader.${form}.js`))
      const line = '^ear{ %body[300] =rough[off] }'
      const reading = reader.readEarcons(line)
      assert.deepEqual(reading.problems, [])
      assert.equal(reading.settings.pitch['{'], 300)
      assert.equal(reading.settings.rough, 0)
      assert.equal(reader.writeEarcons(reading.settings), line)
      const text = '{_A x {_B y }_A z }_B'
      const moves = reader.pairMoves(reader.scanPairLabels(text), 0, text.indexOf('y'), reading.settings)
      assert.deepEqual(moves.entered.map((e) => e.pair.label), ['A', 'B'])
      assert.equal(Math.round(moves.entered[0].click.pitch), 300)
    }
  })

  it('reader sounds a click in the wayfind voice, says where a caret stands, and relates the named containers of two regions', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<{
        readEarcons: (text: string) => { settings: unknown; problems: unknown[] }
        scanPairLabels: (text: string) => unknown
        pairSound: (scan: unknown, settings?: unknown) => { clicks: unknown[] }
        renderClick: (click: unknown, sampleRate?: number, settings?: unknown) => Float32Array
        wayfindEvents: (click: unknown, settings: unknown) => unknown[]
        WAYFIND_TEXTURES: Record<string, unknown>
        addressAt: (source: string, offset: number) => { text: string; anchor: string | null }
        caretWalkCues: (source: string) => Array<{ enteredNames: string[]; leftNames: string[] }>
        saidWithClicks: (source: string) => { items: Array<{ kind: string }> }
        regionResonance: (reference: string, candidate: string) => { relations: unknown[] | null }
        describeContainerRelation: (relation: unknown) => string
        resonanceClicks: (relation: unknown) => unknown[]
      }>(path.join(releaseDir, `reader.${form}.js`))
      const wayfind = reader.readEarcons('^ear{ =voice[wayfind] }')
      assert.deepEqual(wayfind.problems, [])
      const text = '#>plan\n^kept{_pot beans }_pot'
      const open = reader.pairSound(reader.scanPairLabels(text), wayfind.settings).clicks[0]
      assert.ok(reader.wayfindEvents(open, wayfind.settings).length > 0)
      assert.ok(reader.renderClick(open, 44100, wayfind.settings).length > 0)
      assert.deepEqual(Object.keys(reader.WAYFIND_TEXTURES), ['{', '[', '(', '<'])
      assert.equal(reader.addressAt(text, text.indexOf('beans')).text, '#>plan › pot')
      assert.deepEqual(reader.caretWalkCues(text).map((step) => [step.enteredNames, step.leftNames]), [[['pot'], []], [[], ['pot']]])
      assert.equal(reader.saidWithClicks('^kept{_pot beans }_pot').items.filter((item) => item.kind === 'click').length, 2)
      const relations = reader.regionResonance('^root{ branch{ task{ old } } }', '^root{ task{ new } lamp[on] }').relations ?? []
      assert.deepEqual(relations.map(reader.describeContainerRelation), [
        'shared {root',
        'removed {root › {branch',
        'moved {root › {branch › {task → {root › {task',
        'added {root › [lamp',
      ])
      assert.deepEqual(relations.map((relation) => reader.resonanceClicks(relation).length), [1, 1, 2, 1])
    }
  })

  it('reader reads a settings line against a host\'s own vocabulary and writes it back', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<{
        readSettingsLine: (text: string, vocabulary: unknown) => { head: { word: string } | null; values: Record<string, unknown>; problems: Array<{ problem: string }> }
        writeSettingsLine: (head: string, values: unknown, vocabulary: unknown) => string
      }>(path.join(releaseDir, `reader.${form}.js`))
      const vocabulary = { cues: { kind: 'choice', choices: ['shaped', 'off'] }, width: { kind: 'number', range: [0, 1] }, hold: { kind: 'choice', choices: ['upright'], marks: ['@'] } }
      const line = reader.readSettingsLine('^board{ =cues[shaped] %width[2] @hold[upright] =zoom[1] }', vocabulary)
      assert.equal(line.head?.word, 'board')
      assert.deepEqual(line.values, { cues: 'shaped', width: 1, hold: 'upright' })
      assert.deepEqual(line.problems.map((p) => p.problem), ['clamped', 'unknown_word'])
      assert.equal(reader.writeSettingsLine('^board', line.values, vocabulary), '^board{ =cues[shaped] %width[1] @hold[upright] }')
    }
  })

  it('reader writes a settings line of quantities and derivations as CSS custom properties', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<{
        readSettingsLine: (text: string, vocabulary: unknown) => { problems: unknown[] }
        writeCssProperties: (line: unknown, vocabulary: unknown, options?: unknown) => string
      }>(path.join(releaseDir, `reader.${form}.js`))
      const vocabulary = { body: { kind: 'quantity', dimension: 'length' }, scale: { kind: 'number', range: [1, 3] }, h1: { kind: 'quantity', dimension: 'length' }, beat: { kind: 'quantity', dimension: 'time' } }
      const line = reader.readSettingsLine('^type{ %body[1rem] %scale[5/4] %h1[@body*@scale^3] %beat[1rem] }', vocabulary)
      assert.equal(line.problems.length, 1)
      assert.equal(reader.writeCssProperties(line, vocabulary), '--spw-body: 1rem;\n--spw-scale: 1.25;\n--spw-h1: calc(var(--spw-body) * 1.953125);')
    }
  })

  it('reader renders the modal voice an ear line picks, and gives its events to a host that renders its own', async () => {
    for (const form of ['min', 'debug']) {
      const reader = await importBundle<{
        readEarcons: (text: string) => { settings: { voice?: string } }
        scanPairLabels: (text: string) => unknown
        pairSound: (scan: unknown, settings?: unknown) => { clicks: unknown[] }
        renderPairSound: (sound: unknown, options?: unknown) => Float32Array
        modalEvents: (click: unknown, settings: unknown) => Array<{ role: string; hertz: number }>
        TEXTURES: Record<string, { name: string }>
      }>(path.join(releaseDir, `reader.${form}.js`))
      const settings = reader.readEarcons('^ear{ =voice[modal] }').settings
      assert.equal(settings.voice, 'modal')
      const sound = reader.pairSound(reader.scanPairLabels('{_kept x }_kept'), settings)
      const [open, close] = sound.clicks
      const forward = reader.modalEvents(open, settings).map((e) => `${e.role}:${e.hertz}`)
      assert.deepEqual(reader.modalEvents(close, settings).map((e) => `${e.role}:${e.hertz}`), [...forward].reverse())
      assert.deepEqual(Object.values(reader.TEXTURES).map((t) => t.name), ['bar', 'string', 'membrane'])
      assert.ok(reader.renderPairSound(sound, { settings }).length > 0)
    }
  })

  it('workbench runs a program, hashes as node:crypto does, and reads a file', async () => {
    for (const form of ['min', 'debug']) {
      const workbench = await importBundle<{
        runSpw: (source: string) => { success: boolean; runtime?: { value: unknown } }
        inspectForm: (source: string) => { selection?: { value?: unknown } }
        createHotSession: unknown
        sha256Hex: (text: string) => string
        parse: (text: string) => { success: boolean }
        highlightHtml: (text: string) => string
        anchors: (text: string) => Array<{ name: string }>
        formAt: (text: string, caret: { line: number; character: number }) => { label: string | null } | null
        formHover: (text: string, caret: { line: number; character: number }) => string | null
      }>(path.join(releaseDir, `workbench.${form}.js`))
      assert.equal(workbench.runSpw('!["hello"]').success, true)
      const query = '.[scene.body.word]{$[form]{maya@cut(?remember{rain}){sun}}}'
      assert.equal(workbench.inspectForm(query).selection?.value, 'rain')
      assert.equal(workbench.runSpw(query).runtime?.value, 'rain')
      const pipeline = '=rain{1} -> ~ -> ! -> $[form] -> .[left.right.mark]'
      assert.equal(workbench.inspectForm(pipeline).selection?.value, '~')
      assert.equal(workbench.runSpw(pipeline).runtime?.value, '~')
      assert.deepEqual(workbench.runSpw('rain -> ?{!{_ .. _}} | sun').runtime?.value, ['rain', 'rain'])
      assert.equal(typeof workbench.createHotSession, 'function')
      const text = '#>door été ^["door"]{ hinge: "oak" }'
      assert.equal(workbench.sha256Hex(text), createHash('sha256').update(text).digest('hex'))
      assert.equal(workbench.parse(text).success, true)
      assert.deepEqual(workbench.anchors(text).map((anchor) => anchor.name), ['door'])
      assert.match(workbench.highlightHtml(text), /spw-keyword/)
      assert.equal(workbench.formAt('^["door"]{ hinge }', { line: 0, character: 2 })?.label, 'door')
      assert.match(workbench.formHover('^["door"]{ hinge }', { line: 0, character: 2 }) ?? '', /Form coupling/)
    }
  })

  it('links debug forms to sibling maps with repo-relative sources and leaves min forms unmapped', async () => {
    for (const variant of ['full', 'lite', 'reader', 'workbench']) {
      const debug = await fs.readFile(path.join(releaseDir, `${variant}.debug.js`), 'utf8')
      assert.match(debug, new RegExp(`\\n//# sourceMappingURL=${variant}\\.debug\\.js\\.map\\n?$`))
      const map = JSON.parse(await fs.readFile(path.join(releaseDir, `${variant}.debug.js.map`), 'utf8'))
      assert.ok((map.sources as string[]).some((source) => source.startsWith('packages/spw-seed/src/')))
      const min = await fs.readFile(path.join(releaseDir, `${variant}.min.js`), 'utf8')
      assert.doesNotMatch(min, /sourceMappingURL/)
    }
  })

  it('carries no absolute host paths in any file', async () => {
    for (const file of manifest.files) {
      const text = await fs.readFile(path.join(releaseDir, file.path), 'utf8')
      assert.ok(!text.includes(rootDir), `${file.path} names the checkout path`)
      assert.ok(!text.includes(os.homedir()), `${file.path} names the home directory`)
    }
  })
})

describe('bundle:parser immutability and refusals', () => {
  let outRoot = ''

  before(async () => {
    outRoot = await makeTempRoot('immutable')
  })

  after(async () => {
    if (outRoot) await fs.rm(outRoot, { recursive: true, force: true })
  })

  it('re-runs an identical cut as a no-op, then refuses to change a published day', async () => {
    const args = ['--release', RELEASE, '--allow-dirty', '--out', outRoot]
    assert.equal((await runBuilder(args)).code, 0)
    const releaseDir = path.join(outRoot, RELEASE)
    const firstManifest = await fs.readFile(path.join(releaseDir, 'manifest.json'))

    const again = await runBuilder(args)
    assert.equal(again.code, 0, again.stderr)
    assert.ok(firstManifest.equals(await fs.readFile(path.join(releaseDir, 'manifest.json'))))

    const tamperedPath = path.join(releaseDir, 'lite.debug.js')
    const original = await fs.readFile(tamperedPath)
    await fs.appendFile(tamperedPath, '\n// tampered\n')
    const refused = await runBuilder(args)
    await fs.writeFile(tamperedPath, original)
    assert.notEqual(refused.code, 0)
    assert.match(refused.stderr, /already published/)
    assert.match(refused.stderr, /lite\.debug\.js/)
    assert.match(refused.stderr, /--patch --target 2026\.10\.13/)
  })

  it('refuses malformed release names and the old offset flag', async () => {
    const badRelease = await runBuilder(['--release', '2026-10-13', '--allow-dirty', '--out', outRoot])
    assert.notEqual(badRelease.code, 0)
    assert.match(badRelease.stderr, /YYYY\.MM\.DD/)
    const offset = await runBuilder(['--release', RELEASE, '--offset', '01', '--allow-dirty', '--out', outRoot])
    assert.notEqual(offset.code, 0)
    assert.match(offset.stderr, /unknown argument/)
  })

  it('refuses a dirty tree without --allow-dirty, and stamps no dirt on a clean one', async () => {
    const cleanRoot = await makeTempRoot('clean')
    try {
      const run = await runBuilder(['--release', RELEASE, '--out', cleanRoot])
      if (await treeIsDirty()) {
        assert.notEqual(run.code, 0)
        assert.match(run.stderr, /working tree is dirty/)
        await assert.rejects(fs.access(path.join(cleanRoot, RELEASE)))
      } else {
        assert.equal(run.code, 0, run.stderr)
        const manifest = await readManifest(path.join(cleanRoot, RELEASE))
        assert.equal(manifest.dirty, undefined)
      }
    } finally {
      await fs.rm(cleanRoot, { recursive: true, force: true })
    }
  })
})

describe('bundle:parser --pre', () => {
  const TARGET = '2026.10.26'
  let outRoot: string
  let revision: string

  before(async () => {
    outRoot = await makeTempRoot('pre')
    revision = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: rootDir })).stdout.trim()
  })

  after(async () => {
    await fs.rm(outRoot, { recursive: true, force: true })
  })

  it('names a prerelease for its target day and numbers it, with prerelease manifest and stamps', async () => {
    const run = await runBuilder(['--pre', '--target', TARGET, '--allow-dirty', '--out', outRoot])
    assert.equal(run.code, 0, run.stderr)
    const name = `${TARGET}-pre.1`
    const manifest = await readManifest(path.join(outRoot, name))
    assert.equal(manifest.name, name)
    assert.equal(manifest.kind, 'prerelease')
    assert.equal(manifest.day, TARGET)
    assert.equal(manifest.pre, 1)
    assert.equal(manifest.workbench.revision, revision)
    const full = await import(pathToFileURL(path.join(outRoot, name, 'full.min.js')).href)
    const stamp = full.SPW_PARSER_BUILD as ParserBuildStamp
    assert.equal(stamp.release, name)
    assert.equal(stamp.prerelease, true)
    assert.equal(full.parse('~door').success, true)
    const alias = await fs.readFile(path.join(outRoot, name, 'parser.js'))
    assert.ok(alias.equals(await fs.readFile(path.join(outRoot, name, 'full.min.js'))))
  })

  it('keeps the same number for the same revision, and takes the next one after another revision', async () => {
    const again = await runBuilder(['--pre', '--target', TARGET, '--allow-dirty', '--out', outRoot])
    assert.equal(again.code, 0, again.stderr)
    await assert.rejects(fs.access(path.join(outRoot, `${TARGET}-pre.2`)))

    const other = path.join(outRoot, `${TARGET}-pre.1`, 'manifest.json')
    const manifest = JSON.parse(await fs.readFile(other, 'utf8'))
    manifest.workbench.revision = '0'.repeat(40)
    await fs.writeFile(other, JSON.stringify(manifest))
    const next = await runBuilder(['--pre', '--target', TARGET, '--allow-dirty', '--out', outRoot])
    assert.equal(next.code, 0, next.stderr)
    assert.equal((await readManifest(path.join(outRoot, `${TARGET}-pre.2`))).pre, 2)
  })

  it('refuses --pre without --target, --release beside --pre, a malformed target, and --target alone', async () => {
    for (const args of [
      ['--pre'],
      ['--pre', '--target', TARGET, '--release', RELEASE],
      ['--pre', '--target', '2026.13.40'],
      ['--release', RELEASE, '--target', TARGET],
    ]) {
      const run = await runBuilder([...args, '--allow-dirty', '--out', outRoot])
      assert.notEqual(run.code, 0, args.join(' '))
    }
  })
})

describe('bundle:parser --patch', () => {
  const DAY = '2026.10.27'
  let outRoot: string

  before(async () => {
    outRoot = await makeTempRoot('patch')
  })

  after(async () => {
    await fs.rm(outRoot, { recursive: true, force: true })
  })

  it('names a patch for the day it fixes, with patch manifest and stamps', async () => {
    const run = await runBuilder(['--patch', '--target', DAY, '--allow-dirty', '--out', outRoot])
    assert.equal(run.code, 0, run.stderr)
    const name = `${DAY}-patch.1`
    const manifest = await readManifest(path.join(outRoot, name))
    assert.equal(manifest.name, name)
    assert.equal(manifest.kind, 'patch')
    assert.equal(manifest.day, DAY)
    assert.equal(manifest.patch, 1)
    assert.equal(manifest.pre, undefined)
    const full = await import(pathToFileURL(path.join(outRoot, name, 'full.min.js')).href)
    const stamp = full.SPW_PARSER_BUILD as ParserBuildStamp
    assert.equal(stamp.release, name)
    assert.equal(stamp.patch, true)
    assert.equal(stamp.prerelease, undefined)
  })

  it('numbers patches apart from prereleases of the same day', async () => {
    const pre = await runBuilder(['--pre', '--target', DAY, '--allow-dirty', '--out', outRoot])
    assert.equal(pre.code, 0, pre.stderr)
    assert.equal((await readManifest(path.join(outRoot, `${DAY}-pre.1`))).kind, 'prerelease')
    const again = await runBuilder(['--patch', '--target', DAY, '--allow-dirty', '--out', outRoot])
    assert.equal(again.code, 0, again.stderr)
    await assert.rejects(fs.access(path.join(outRoot, `${DAY}-patch.2`)))
  })

  it('refuses --patch without --target, --release beside --patch, and --pre with --patch', async () => {
    for (const args of [
      ['--patch'],
      ['--patch', '--target', DAY, '--release', DAY],
      ['--pre', '--patch', '--target', DAY],
    ]) {
      const run = await runBuilder([...args, '--allow-dirty', '--out', outRoot])
      assert.notEqual(run.code, 0, args.join(' '))
    }
  })
})
