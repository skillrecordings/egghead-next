import {readFileSync} from 'fs'
import {join} from 'path'

test('security.txt says where to write', () => {
  const file = join(process.cwd(), 'public/.well-known/security.txt')
  expect(readFileSync(file, 'utf8')).toBe(
    [
      'Contact: mailto:support@egghead.io',
      'Expires: 2027-12-01T00:00:00.000Z',
      'Preferred-Languages: en',
      'Canonical: https://egghead.io/.well-known/security.txt',
      '',
    ].join('\n'),
  )
})
