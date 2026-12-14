import { expect, it } from 'vitest'
import { formatSpw } from './format-spw'

it.each([
  ['maya@cut[rough]{rain}', 'maya @cut[rough]{rain}'],
  ['remember{rain}?', 'remember{rain} ?'],
  ['=x{1} -> $[form] -> .[word]', '= x{1} -> $[form] -> .[word]'],
  ['~ door', '~door'],
  ['~!rain', '~ !rain'],
  ['rain // note', 'rain'],
  ['rain', 'sun'],
])('refuses a new reading for %s', (source, changed) => {
  expect(formatSpw(source, changed)).toBe(source)
})

it('keeps offsets inside strings, comments and line breaks intact while formatting', () => {
  const input = '  maya@cut[ rough ]{ "🫙  jar" ,rain } // a  b\r\n~!word{ rain }'
  const expected = '  maya@cut[rough]{"🫙  jar", rain} // a  b\r\n~!word{rain}'
  expect(formatSpw(input)).toBe(expected)
  expect(formatSpw(expected)).toBe(expected)
  expect(formatSpw('rain{  ')).toBe('rain{  ')
})
