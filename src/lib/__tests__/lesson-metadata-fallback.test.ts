import {loadLesson, loadLessonMetadataFromGraphQL} from '../lessons'
import {loadLessonComments} from '../lesson-comments'
import {getGraphQLClient} from '@/utils/configured-graphql-client'
import {getCourseBuilderLesson} from '../get-course-builder-metadata'
import {getRedis} from '../upstash-redis'

jest.mock('@/utils/configured-graphql-client', () => ({
  getGraphQLClient: jest.fn(),
}))
jest.mock('@/utils/get-access-token-from-cookie', () => ({
  __esModule: true,
  default: () => undefined,
}))
jest.mock('../get-course-builder-metadata', () => ({
  getCourseBuilderLesson: jest.fn(),
  getCourseBuilderLessonCourse: jest.fn(async () => null),
}))
jest.mock('../upstash-redis', () => ({getRedis: jest.fn()}))

const slug = 'graphql-use-relay-s-input-object-mutations'
const publicRest = {
  id: 1635,
  slug,
  title: 'Use Relay’s Input Object Mutations',
  summary: 'Public lesson summary',
  duration: 120,
  free_forever: false,
  instructor: {
    slug: 'example',
    full_name: 'Example Instructor',
    email: 'private@example.invalid',
  },
  tags: [{name: 'graphql', label: 'GraphQL', private: 'not public'}],
  // Even if REST accidentally returns these, the fallback must not forward them.
  transcript: 'private text',
  subtitles_url: 'private subtitles',
  hls_url: 'private video',
  lesson_view_url: 'private view',
  download_url: 'private download',
  casting_words_order: 'private',
}
const originalFetch = global.fetch
const originalLogLevel = process.env.LOG_LEVEL
const originalAuthDomain = process.env.NEXT_PUBLIC_AUTH_DOMAIN
const request = jest.fn()
const fetchRest = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  ;(getRedis as jest.Mock).mockReturnValue(null)
  delete process.env.LOG_LEVEL
  process.env.NEXT_PUBLIC_AUTH_DOMAIN = 'https://rails.example'
  global.fetch = fetchRest
  fetchRest.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => publicRest,
  })
  request.mockRejectedValue({
    response: {status: 403},
    message: 'sensitive upstream data',
  })
  ;(getGraphQLClient as jest.Mock).mockReturnValue({request})
  ;(getCourseBuilderLesson as jest.Mock).mockResolvedValue(null)
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  global.fetch = originalFetch
  if (originalAuthDomain === undefined)
    delete process.env.NEXT_PUBLIC_AUTH_DOMAIN
  else process.env.NEXT_PUBLIC_AUTH_DOMAIN = originalAuthDomain
  if (originalLogLevel === undefined) delete process.env.LOG_LEVEL
  else process.env.LOG_LEVEL = originalLogLevel
  jest.restoreAllMocks()
})

test.each([403, 429, 500, 502])(
  'GraphQL %i and comments failures recover a public shell with one diagnostic',
  async (status) => {
    request.mockRejectedValue({response: {status}})
    const lesson = await loadLesson(slug)
    expect(lesson).toMatchObject({
      slug,
      title: publicRest.title,
      description: publicRest.summary,
      comments: [],
      transcript: null,
      hls_url: null,
      lesson_view_url: null,
    })
    expect(lesson.instructor).not.toHaveProperty('email')
    expect(lesson.tags[0]).not.toHaveProperty('private')
    expect(lesson).not.toHaveProperty('casting_words_order')
    expect(fetchRest).toHaveBeenCalledWith(
      `https://rails.example/api/v1/lessons/${slug}`,
      {credentials: 'omit'},
    )
    expect(console.warn).toHaveBeenCalledTimes(1)
    expect(console.error).not.toHaveBeenCalled()
    const diagnostic = JSON.parse((console.warn as jest.Mock).mock.calls[0][0])
    expect(diagnostic).toMatchObject({
      event: 'lesson.loadLesson.degraded',
      metadata: {
        graphql_status: status,
        rest_status: 200,
        rest_recovered: true,
      },
      comments: {status},
    })
    expect(JSON.stringify(diagnostic)).not.toContain('sensitive')
  },
)

test('network failure also recovers without logging upstream error text', async () => {
  request.mockRejectedValue(new Error('sensitive upstream data'))
  expect((await loadLesson(slug)).slug).toBe(slug)
  expect((console.warn as jest.Mock).mock.calls[0][0]).not.toContain(
    'sensitive upstream data',
  )
})

test('successful GraphQL needs no REST fallback and retains normal comments', async () => {
  request.mockImplementation(async (query: string) =>
    query.includes('getLessonComments')
      ? {lesson_comments: [{id: 1}]}
      : {lesson: {slug, title: 'From GraphQL'}},
  )
  expect(await loadLesson(slug)).toMatchObject({
    slug,
    title: 'From GraphQL',
    comments: [{id: 1}],
  })
  expect(fetchRest).not.toHaveBeenCalled()
  expect(console.warn).not.toHaveBeenCalled()
})

test('successful CB overrides still win over the REST shell', async () => {
  ;(getCourseBuilderLesson as jest.Mock).mockResolvedValue({
    slug,
    title: 'CB title',
    description: 'CB body',
  })
  expect(await loadLesson(slug)).toMatchObject({
    slug,
    title: 'CB title',
    description: 'CB body',
  })
})

test.each([403, 429, 500])(
  'GraphQL %i never writes the enabled missing-lesson cache',
  async (status) => {
    const misses = new Map<string, boolean>()
    const redis = {
      get: jest.fn(async (key: string) => misses.get(key) ?? null),
      set: jest.fn(async (key: string, value: boolean) => {
        misses.set(key, value)
        return 'OK'
      }),
    }
    ;(getRedis as jest.Mock).mockReturnValue(redis)
    request.mockRejectedValue({response: {status}})
    const uncachedSlug = `${slug}-transient-${status}`
    await loadLessonMetadataFromGraphQL(uncachedSlug)
    await loadLessonMetadataFromGraphQL(uncachedSlug)
    expect(redis.get).toHaveBeenCalledTimes(2)
    expect(redis.set).not.toHaveBeenCalled()
    expect(misses.size).toBe(0)
    expect(request).toHaveBeenCalledTimes(2)
    expect(fetchRest).toHaveBeenCalledTimes(2)
  },
)

test('legacy message-based 404 still writes the miss cache and skips repeat lookups', async () => {
  const misses = new Map<string, boolean>()
  const redis = {
    get: jest.fn(async (key: string) => misses.get(key) ?? null),
    set: jest.fn(async (key: string, value: boolean) => {
      misses.set(key, value)
      return 'OK'
    }),
  }
  ;(getRedis as jest.Mock).mockReturnValue(redis)
  request.mockRejectedValue(new Error('GraphQL Error (Code: 404): Not Found'))
  const missingSlug = 'legacy-message-only-missing-lesson'
  expect(await loadLessonMetadataFromGraphQL(missingSlug)).toEqual({})
  expect(await loadLessonMetadataFromGraphQL(missingSlug)).toEqual({})
  expect(redis.get).toHaveBeenCalledTimes(1)
  expect(redis.set).toHaveBeenCalledWith(
    expect.stringMatching(/^graphql:lesson:miss:/),
    true,
    {ex: 60 * 60 * 6},
  )
  expect(misses.size).toBe(1)
  expect(request).toHaveBeenCalledTimes(1)
  expect(fetchRest).not.toHaveBeenCalled()
})

test('HTTP 404 remains the existing missing-lesson class, with no REST bypass', async () => {
  request.mockRejectedValue({response: {status: 404}})
  expect(
    await loadLessonMetadataFromGraphQL('definitely-missing-lesson-404'),
  ).toEqual({})
  expect(fetchRest).not.toHaveBeenCalled()
})

test.each([
  {ok: false, status: 404, json: async () => publicRest},
  {ok: true, status: 200, json: async () => ({title: 'missing slug'})},
])('failed or malformed REST never fabricates metadata', async (response) => {
  fetchRest.mockResolvedValue(response)
  expect(await loadLessonMetadataFromGraphQL(slug)).toEqual({})
  expect(console.warn).toHaveBeenCalledTimes(1)
})

test('standalone comments failure logs once and returns an empty array', async () => {
  expect(await loadLessonComments(slug)).toEqual([])
  expect(console.warn).toHaveBeenCalledTimes(1)
  expect(console.error).not.toHaveBeenCalled()
})

test('an unavailable REST source is not misclassified as a missing lesson', async () => {
  fetchRest.mockRejectedValue(new Error('network unavailable'))
  await expect(loadLesson(slug)).rejects.toThrow(
    'Lesson metadata sources unavailable',
  )
})

test('REST 404 after GraphQL failure still means a missing lesson', async () => {
  fetchRest.mockResolvedValue({ok: false, status: 404})
  await expect(loadLesson(slug)).rejects.toThrow(
    'Unable to lookup lesson metadata',
  )
})

test('only comments failing produces one diagnostic without a REST request', async () => {
  request.mockImplementation(async (query: string) => {
    if (query.includes('getLessonComments')) {
      throw Object.assign(new Error('Forbidden'), {response: {status: 403}})
    }
    return {lesson: {slug, title: 'From GraphQL'}}
  })
  expect(await loadLesson(slug)).toMatchObject({slug, comments: []})
  expect(fetchRest).not.toHaveBeenCalled()
  expect(console.warn).toHaveBeenCalledTimes(1)
})

test('--no-log suppresses degraded-path logs', async () => {
  process.argv.push('--no-log')
  try {
    await loadLesson(slug)
    expect(console.warn).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
    expect(console.log).not.toHaveBeenCalled()
  } finally {
    process.argv.pop()
  }
})

test('LOG_LEVEL=off suppresses degraded-path logs', async () => {
  process.env.LOG_LEVEL = 'off'
  await loadLesson(slug)
  expect(console.warn).not.toHaveBeenCalled()
  expect(console.error).not.toHaveBeenCalled()
  expect(console.log).not.toHaveBeenCalled()
})
