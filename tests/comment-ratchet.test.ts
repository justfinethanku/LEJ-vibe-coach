import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkRepo,
  checkSourceAgainstRatchet,
  countNonDirectiveComments,
} from '../scripts/comment-ratchet.mjs'

test('comment ratchet accepts tool directives, URLs, and regex literals', () => {
  const ts = [
    '// eslint-disable-next-line no-console',
    '// @ts-expect-error intentional',
    "const url = 'https://example.com//not-a-comment'",
    'const re = /https:\\/\\/example/g',
  ].join('\n')
  assert.deepEqual(countNonDirectiveComments('src/new.ts', ts), { comments: 0, lines: 0 })
})

test('comment ratchet rejects new file comments, JSX comments, and multi-line budget growth', () => {
  assert.equal(
    checkSourceAgainstRatchet('src/fresh.ts', '// unbudgeted\nexport const x = 1\n', {}).length,
    2,
  )
  const tsx = 'export function A() {\n  return <div>{/* jsx */}</div>\n}\n'
  assert.deepEqual(countNonDirectiveComments('src/A.tsx', tsx), { comments: 1, lines: 1 })
  assert.equal(checkSourceAgainstRatchet('src/A.tsx', tsx, {}).length, 2)

  const oneLine = '// single invariant\nexport const x = 1\n'
  assert.deepEqual(checkSourceAgainstRatchet('src/kept.ts', oneLine, { 'src/kept.ts': 1 }), [])

  const twoLines = '// line one\n// line two\nexport const x = 1\n'
  const errs = checkSourceAgainstRatchet('src/kept.ts', twoLines, { 'src/kept.ts': 1 })
  assert.equal(errs.length, 1)
  assert.match(errs[0], /lines exceed ratchet limit 1/)
})

test('repository passes the checked-in comment ratchet', () => {
  assert.deepEqual(checkRepo(), [])
})
