/** @jest-environment node */
import {NextRequest} from 'next/server'
import {isValidCioId} from '@/utils/cio/cio-id'
import {getCanonicalContentQueryRedirect} from '../content-query-canonicalization'

const ours = 'co_89fb0505ddca01cede0a'
const theirs = '0a1b0c2d3e4f5061'

beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => {}))
afterEach(() => jest.restoreAllMocks())

const open = (path: string) =>
  getCanonicalContentQueryRedirect(new NextRequest(`https://egghead.io${path}`))

test.each([
  [`/courses/one?cio_id=${ours}`, ours],
  [`/lessons/one?_cio_id=${theirs}&cio_id=${ours}`, ours],
  ['/q?cio_id=someone%40example.com', 'someone@example.com'],
  [`/q?_cio_id=${theirs}`, undefined],
  ['/q?cio_id=', undefined],
  [`/q?cio_id=${theirs}`, undefined],
  ['/q?cio_id=..', undefined],
])('%s keeps %s', (path, kept) => {
  const response = open(path)
  expect(response?.headers.get('location')).toBe(
    `https://egghead.io${path.split('?')[0]}`,
  )
  expect(response?.cookies.get('cio_id')?.value).toBe(kept)
})

test.each([
  ours,
  'co_89fb0505ddca0',
  'someone-id',
  'someone@example.com',
  'cio_name@example.com',
  '6f1c2f0e-5a0b-4c7e-9d7a-0a1b0c2d3e4f',
])('%s can be ours', (id) => expect(isValidCioId(id)).toBe(true))

test.each([theirs, `${theirs}0a`, `${theirs}0a1b`, `cio_${theirs}`, 'cio_1'])(
  '%s is not',
  (id) => expect(isValidCioId(id)).toBe(false),
)
