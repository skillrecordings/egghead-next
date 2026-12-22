/** @jest-environment node */
// The real route, loaders and GraphQL client. Only the network is replaced, by
// a Rails that streams a paid lesson to one member's token.
import superjson from 'superjson'

const mockFetch = jest.fn()
jest.mock('cross-fetch', () => ({
  ...jest.requireActual('cross-fetch'),
  __esModule: true,
  default: (...args: unknown[]) => mockFetch(...args),
}))
jest.mock('@/server/prisma', () => ({prisma: {}}))
jest.mock('@/lib/get-course-builder-metadata', () => ({
  getCourseBuilderLesson: async () => null,
  getCourseBuilderLessonCourse: async () => null,
}))
jest.mock('@/lib/upstash-redis', () => ({getRedis: () => null}))

const STREAM = 'https://media.example/lesson.m3u8'
const siteClientId = process.env.NEXT_PUBLIC_CLIENT_ID
let route: typeof import('@/app/api/trpc/[trpc]/route')
let NextRequest: typeof import('next/server').NextRequest
let cookieName: string
let free = false

const rails = async (_url: string, {headers, body}: any) => {
  const auth = headers.Authorization
  const known = !auth || auth === 'Bearer member' || auth === 'Bearer visitor'
  const lesson = {
    id: 1,
    slug: 'a-lesson',
    title: 'A Lesson',
    path: '/lessons/a-lesson',
    free_forever: free,
    hls_url: free || auth === 'Bearer member' ? STREAM : null,
    lesson_view_url: auth ? 'https://rails.example/view' : null,
  }
  const data = body.includes('getLessonComments')
    ? {lesson_comments: []}
    : {lesson}
  return {
    ok: known,
    status: known ? 200 : 403,
    headers: {get: () => 'application/json'},
    json: async () => (known ? {data} : {}),
    text: async () => '',
  }
}

// The public copy loadLesson falls back to, which never has streams.
const restIs = (status: number) =>
  jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: status === 200,
    status,
    json: async () => ({id: 1, slug: 'a-lesson', title: 'A Lesson'}),
  } as any)

const request = (path: string, token?: string, init: object = {}) =>
  new NextRequest(`http://localhost/api/trpc/${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token && {cookie: `${cookieName}=${token}`}),
    },
  })

const askFor = async (token?: string) => {
  const input = encodeURIComponent(
    JSON.stringify({0: superjson.serialize({slug: 'a-lesson'})}),
  )
  const res = await route.GET(
    request(`lesson.getLessonbySlug?batch=1&input=${input}`, token),
  )
  const [{result}] = await res.json()
  return {
    lesson: superjson.deserialize(result.data) as any,
    cache: res.headers.get('cache-control'),
  }
}

// What the page does around it, with the viewer's own token.
const askForViewUrl = (token: string) =>
  route.POST(
    request('lesson.getLessonViewUrl?batch=1', token, {
      method: 'POST',
      body: JSON.stringify({0: superjson.serialize({slug: 'a-lesson'})}),
    }),
  )

beforeEach(() => {
  jest.resetModules()
  // Set in production, and what made every client share one headers object.
  process.env.NEXT_PUBLIC_CLIENT_ID = 'site-client'
  jest.spyOn(console, 'log').mockImplementation(() => undefined)
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  mockFetch.mockReset()
  mockFetch.mockImplementation(rails)
  free = false
  route = require('@/app/api/trpc/[trpc]/route')
  NextRequest = require('next/server').NextRequest
  cookieName = require('@/utils/auth').ACCESS_TOKEN_KEY
  restIs(200)
})

afterEach(() => jest.restoreAllMocks())

afterAll(() => {
  if (siteClientId === undefined) delete process.env.NEXT_PUBLIC_CLIENT_ID
  else process.env.NEXT_PUBLIC_CLIENT_ID = siteClientId
})

test("a member gets a paid lesson's stream on a fresh server", async () => {
  const {lesson, cache} = await askFor('member')

  expect(lesson.hls_url).toBe(STREAM)
  expect(lesson.lesson_view_url).toBeNull()
  expect(cache).toBe('private, no-store')
})

test('nobody else gets it, even right after a member', async () => {
  await askForViewUrl('member')
  await askFor('member')

  for (const token of [undefined, 'visitor']) {
    const {lesson} = await askFor(token)
    expect(lesson.slug).toBe('a-lesson')
    expect(lesson.hls_url).toBeNull()
  }
})

test.each([200, 503])(
  "a stale token gets what someone signed out does, when Rails' public copy answers %p",
  async (status) => {
    restIs(status)
    expect((await askFor('stale')).lesson.hls_url).toBeNull()

    free = true
    const {lesson} = await askFor('stale')
    expect(lesson.slug).toBe('a-lesson')
    expect(lesson.hls_url).toBe(STREAM)
  },
)
