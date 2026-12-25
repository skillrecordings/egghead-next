import {NextRequest} from 'next/server'
import {createUrl} from '@/lib/search-url-builder'
import {getCanonicalSearchQueryRedirect} from '../search-query-canonicalization'

const origin = 'https://egghead.io'
const redirect = (path: string) =>
  getCanonicalSearchQueryRedirect(new NextRequest(new URL(path, origin)))

test.each(['c#', 'c++', 'R&D', '100% css', '"exact match"', 'café', 'a=b'])(
  'accepts the search writer output for %s without redirecting',
  (query) => {
    const path = createUrl({query})
    expect(path).toBe('/q?' + new URLSearchParams({q: query}))
    expect(redirect(path)).toBeNull()
  },
)

const canonical = [
  '/q?tags=react&type=lesson',
  '/q?instructors=kent-c-dodds&tags=react',
  '/q?access_state=free&type=lesson',
  '/q?page=2&type=lesson',
  '/q?a=1&type=lesson',
  '/q?post=podcasts&type=podcast',
  '/q?a=two&type=lesson&a=&a=one&a=one',
  '/q?q=react%20hooks&sortBy=published_at%3Adesc%2C_rank%3Aasc',
  '/q?q=react+hooks&sortBy=published_at:desc,_rank:asc',
]

test.each(canonical)('does not redirect equivalent parameters: %s', (path) => {
  expect(redirect(path)).toBeNull()
})

const changes = [
  ['/q?tags=react', '/q/react'],
  ['/q/resources-by-hiro', '/q/resources-by-hiroko'],
  ['/q/resources-by-kassandra-perch', '/q/resources-by-kassian-rosner-wren'],
  ['/q/resources-by-ramon-huidobro', '/q/resources-by-carmen-huidobro'],
  [
    '/q?instructors=kentcdodds&type=course',
    '/q?type=course&instructors=kent-c-dodds',
  ],
  ['/q/react-and-redux?page=2', '/q?page=2&tags=react%2Credux'],
  ['/q/react?q=react%20hooks', '/q?q=react+hooks&tags=react'],
  [
    '/q?refinementList[_tags][0]=React&refinementList[type][]=lesson',
    '/q?type=lesson&tags=react',
  ],
  [
    '/q?refinementList[instructor_name]=Kent+C.+Dodds&refinementList[access_state]=free',
    '/q?access_state=free&instructors=kent-c-dodds',
  ],
  ['/q?page=1&q=&type=lesson&type=course', '/q?type=lesson'],
  [
    '/q/react?x=b&type=lesson&x=&x=a&x=a',
    '/q?type=lesson&tags=react&x=b&x=&x=a&x=a',
  ],
]

test.each(changes)('still canonicalizes %s to %s', (path, expected) => {
  const response = redirect(path)
  expect(response?.status).toBe(307)
  expect(response?.headers.get('location')).toBe(origin + expected)
  expect(redirect(expected)).toBeNull()
})

test.each([...canonical, ...changes.map(([path]) => path)])(
  'settles within one redirect even if the next request sorts keys: %s',
  (path) => {
    const next = new URL(
      redirect(path)?.headers.get('location') ?? path,
      origin,
    )
    next.searchParams.sort()
    expect(redirect(next.href)).toBeNull()
  },
)
