import {
  loadLesson,
  loadLessonMetadataFromGraphQL,
  LessonMetadataUnavailableError,
} from '../lessons'
import {
  loadPublicLessonFromRest,
  LESSON_REST_TIMEOUT_MS,
} from '../lesson-rest-metadata'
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

test.each([403, 500, 502])(
  'GraphQL %i and comments failures recover a public shell with one diagnostic',
  async (status) => {
    request.mockRejectedValue({response: {status}})
    const lesson = await loadLesson(slug)
    expect(lesson).toMatchObject({
      slug,
      title: publicRest.title,
      description: publicRest.summary,
      comments: [],
      free_forever: false,
      lesson_view_url: null,
    })
    expect(lesson).not.toHaveProperty('transcript')
    expect(lesson).not.toHaveProperty('hls_url')
    expect(lesson).not.toHaveProperty('download_url')
    expect(lesson.instructor).not.toHaveProperty('email')
    expect(lesson.tags[0]).not.toHaveProperty('private')
    expect(lesson).not.toHaveProperty('casting_words_order')
    expect(fetchRest).toHaveBeenCalledWith(
      `https://rails.example/api/v1/lessons/${slug}`,
      {credentials: 'omit', signal: expect.any(AbortSignal)},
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
    expect(fetchRest).toHaveBeenCalledTimes(status === 429 ? 0 : 2)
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

test.each([400, 401, 429])(
  'GraphQL %i does not fan out to the same backend through REST',
  async (status) => {
    request.mockRejectedValue({response: {status}})
    await expect(loadLesson(slug)).rejects.toBeInstanceOf(
      LessonMetadataUnavailableError,
    )
    expect(fetchRest).not.toHaveBeenCalled()
  },
)

test('available Course Builder data supplies a complete public shell during a 429', async () => {
  request.mockRejectedValue({response: {status: 429}})
  ;(getCourseBuilderLesson as jest.Mock).mockResolvedValue({
    title: 'CB title',
    description: 'CB body',
  })
  const onMetadataDegraded = jest.fn()
  expect(
    await loadLesson(
      slug,
      undefined,
      false,
      {},
      {includeComments: false, onMetadataDegraded},
    ),
  ).toMatchObject({
    slug,
    path: `/lessons/${slug}`,
    title: 'CB title',
    description: 'CB body',
    free_forever: false,
    lesson_view_url: null,
  })
  expect(onMetadataDegraded).toHaveBeenCalledTimes(1)
  expect(fetchRest).not.toHaveBeenCalled()
})

test.each(['headers', 'body'])(
  'REST timeout aborts stalled %s and clears its timer',
  async (phase) => {
    jest.useFakeTimers()
    let signal: AbortSignal | undefined
    fetchRest.mockImplementation((_url: string, options: RequestInit) => {
      signal = options.signal ?? undefined
      const untilAbort = () =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal?.reason), {
            once: true,
          })
        })
      return phase === 'headers'
        ? untilAbort()
        : Promise.resolve({ok: true, status: 200, json: untilAbort})
    })
    try {
      const result = loadPublicLessonFromRest(slug)
      await Promise.resolve()
      jest.advanceTimersByTime(LESSON_REST_TIMEOUT_MS - 1)
      expect(signal?.aborted).toBe(false)
      jest.advanceTimersByTime(1)
      await expect(result).resolves.toEqual({metadata: {}, status: null})
      expect(signal?.aborted).toBe(true)
      expect(jest.getTimerCount()).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  },
)

test('REST success clears its timeout', async () => {
  jest.useFakeTimers()
  try {
    await loadPublicLessonFromRest(slug)
    expect(jest.getTimerCount()).toBe(0)
  } finally {
    jest.useRealTimers()
  }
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
