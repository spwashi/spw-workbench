import { copyFile, mkdir } from 'node:fs/promises'
import { build } from 'esbuild'
import { samples } from './mark-effects'

const out = 'dist/longest-night'
const cards = samples()
function forms(name: string) {
  const card = cards.find(c => c.name === 'wonder_trial_' + name)
  if (!card) throw Error(`Missing exhibit trial ${name}`)
  return card.forms
}

await mkdir(out, { recursive: true })
await build({
  stdin: {
    contents: `
      export { runSpw } from './packages/spw-runtime/src/index'
      export { readReactant, readLine } from './packages/spw-seed/src/index'
      export const finish = ${JSON.stringify(forms('finish'))}
      export const scene = ${JSON.stringify(forms('scene'))}
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  globalName: 'Spw',
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  tsconfig: 'tsconfig.base.json',
  minify: true,
  outfile: `${out}/spw.js`,
})
await copyFile('.agents/plans/mark-effects/longest-night.html', `${out}/index.html`)
console.log(`Open ${out}/index.html`)
