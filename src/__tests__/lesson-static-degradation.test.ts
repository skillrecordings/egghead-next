import {getStaticPaths, getStaticProps} from '@/pages/lessons/[slug]'
import hotLessonPaths from '@/data/hot-lesson-paths.json'
import {getGraphQLClient} from '@/utils/configured-graphql-client'
import {
  getCourseBuilderLesson,
  getCourseBuilderLessonCourse,
} from '@/lib/get-course-builder-metadata'
import {getRedis} from '@/lib/upstash-redis'
import {logEvent} from '@/utils/structured-log'
const {createUrlSet} = require('next-sitemap/dist/cjs/url/create-url-set')
const {transformSitemap} = require('next-sitemap/dist/cjs/config')
const sitemapConfig = require('../../next-sitemap')

jest.mock('@/utils/configured-graphql-client', () => ({
  getGraphQLClient: jest.fn(),
}))
jest.mock('@/utils/get-access-token-from-cookie', () => ({
  __esModule: true,
  default: () => undefined,
}))
jest.mock('@/lib/get-course-builder-metadata', () => ({
  getCourseBuilderLesson: jest.fn(),
  getCourseBuilderLessonCourse: jest.fn(async () => null),
}))
jest.mock('@/lib/upstash-redis', () => ({getRedis: jest.fn()}))
jest.mock('@/utils/structured-log', () => ({
  logEvent: jest.fn(),
  timeEvent: async (
    _event: string,
    _data: unknown,
    load: () => Promise<unknown>,
  ) => load(),
}))
jest.mock('@/server/with-header-banner-props', () => ({
  withHeaderBannerStaticProps: (_route: string, fn: unknown) => fn,
}))
jest.mock('@/components/pages/lessons/lesson', () => () => null)
jest.mock('@/app/_trpc/client', () => ({trpc: {}}))
jest.mock('@/player', () => ({VideoProvider: () => null}))
jest.mock('@/context/viewer-context', () => ({useViewer: () => ({})}))
jest.mock('@/machines/lesson-machine', () => ({lessonMachine: {}}))
jest.mock('@/components/generic-error-boundary', () => ({
  GenericErrorBoundary: () => null,
}))

const originalFetch = global.fetch
const request = jest.fn()
const fetchRest = jest.fn()
const misses = new Map<string, boolean>()
const redis = {
  get: jest.fn(async (key: string) => misses.get(key) ?? null),
  set: jest.fn(async (key: string, value: boolean) => {
    misses.set(key, value)
    return 'OK'
  }),
}
const generate = (slug: string, revalidateReason?: string) =>
  getStaticProps({params: {slug}, revalidateReason} as any)

beforeEach(() => {
  jest.clearAllMocks()
  misses.clear()
  global.fetch = fetchRest
  ;(getRedis as jest.Mock).mockReturnValue(redis)
  ;(getGraphQLClient as jest.Mock).mockReturnValue({request})
  ;(getCourseBuilderLesson as jest.Mock).mockResolvedValue(null)
  ;(getCourseBuilderLessonCourse as jest.Mock).mockResolvedValue(null)
  request.mockRejectedValue({response: {status: 429}})
})
afterEach(() => {
  global.fetch = originalFetch
})

test('a 429 storm finishes static generation and the next ISR attempt recovers every temporary absence', async () => {
  const slugs = Array.from(
    {length: 24},
    (_, index) => `${index % 2 === 0 ? 'cb' : 'rails'}-storm-lesson-${index}`,
  )
  ;(getCourseBuilderLesson as jest.Mock).mockImplementation(
    async (slug: string) =>
      slug.startsWith('cb-')
        ? {title: 'Course Builder title', description: 'Course Builder body'}
        : null,
  )

  // Real loadLesson + getStaticProps run for every path. Only external
  // GraphQL, Redis and CB boundaries are faked; no loader result is stubbed.
  const results = await Promise.all(slugs.map((slug) => generate(slug)))
  expect(results).toHaveLength(slugs.length)
  results.forEach((result, index) => {
    if (index % 2 === 0) {
      expect(result).toMatchObject({
        props: {
          initialLesson: {
            slug: slugs[index],
            title: 'Course Builder title',
            lesson_view_url: null,
          },
        },
        revalidate: 60,
      })
    } else {
      expect(result).toEqual({notFound: true, revalidate: 60})
    }
  })
  expect(fetchRest).not.toHaveBeenCalled()
  expect(redis.set).not.toHaveBeenCalled()
  expect(misses.size).toBe(0)
  expect(request).toHaveBeenCalledTimes(slugs.length)

  request.mockImplementation(
    async (_query: string, {slug}: {slug: string}) => ({
      lesson: {
        slug,
        title: 'Recovered Rails title',
        description: 'Recovered body',
        tags: [],
        collection: null,
      },
    }),
  )
  const recovered = await Promise.all(slugs.map((slug) => generate(slug)))
  recovered.forEach((result, index) => {
    expect(result).toMatchObject({
      props: {initialLesson: {slug: slugs[index]}},
      revalidate: 3600,
    })
    expect(result).not.toHaveProperty('notFound')
  })
  expect(request).toHaveBeenCalledTimes(slugs.length * 2)
  expect(redis.get).toHaveBeenCalledTimes(slugs.length * 2)
  expect(redis.set).not.toHaveBeenCalled()
  expect(fetchRest).not.toHaveBeenCalled()
})

test.each([403, 500])(
  'failed fallback after GraphQL %i cannot fail prerender',
  async (status) => {
    request.mockRejectedValue({response: {status}})
    fetchRest.mockRejectedValue(new Error('REST unavailable'))
    await expect(generate(`failed-fallback-${status}`)).resolves.toEqual({
      notFound: true,
      revalidate: 60,
    })
    expect(redis.set).not.toHaveBeenCalled()
  },
)

test('malformed REST 200 degrades to a short-lived notFound, then can recover', async () => {
  request.mockRejectedValue({response: {status: 403}})
  fetchRest.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({title: 'No lesson identity', instructor: {slug: null}}),
  })
  await expect(generate('malformed-rest-200')).resolves.toEqual({
    notFound: true,
    revalidate: 60,
  })
  expect(redis.set).not.toHaveBeenCalled()

  fetchRest.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      id: 1,
      slug: 'malformed-rest-200',
      title: 'Recovered public title',
    }),
  })
  await expect(generate('malformed-rest-200')).resolves.toMatchObject({
    props: {
      initialLesson: {
        slug: 'malformed-rest-200',
        title: 'Recovered public title',
      },
    },
    revalidate: 60,
  })
  expect(redis.set).not.toHaveBeenCalled()
})

test.each([429, 403])(
  'degraded paid CB props after GraphQL %i contain no transcript, playback id or download',
  async (status) => {
    request.mockRejectedValue({response: {status}})
    fetchRest.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: 1,
        slug: 'paid-cb-shell',
        title: 'Public REST title',
      }),
    })
    ;(getCourseBuilderLesson as jest.Mock).mockResolvedValue({
      title: 'Public CB title',
      description: 'Public CB summary',
      transcript: 'PAID_TRANSCRIPT_SENTINEL',
      muxPlaybackId: 'PAID_PLAYBACK_SENTINEL',
      muxAssetId: 'PAID_ASSET_SENTINEL',
      download_url: 'https://example.invalid/PAID_DOWNLOAD_SENTINEL',
      // CB has not positively established that this lesson is free.
    })
    const result = await generate('paid-cb-shell')
    expect(result).toMatchObject({
      props: {initialLesson: {title: 'Public CB title', free_forever: false}},
      revalidate: 60,
    })
    if (!('props' in result)) throw new Error('Expected public shell props')
    const props = await result.props
    const lesson = props.initialLesson
    expect(lesson).not.toHaveProperty('transcript')
    expect(lesson).not.toHaveProperty('muxPlaybackId')
    expect(lesson).not.toHaveProperty('muxAssetId')
    expect(lesson).not.toHaveProperty('download_url')
    expect(JSON.stringify(props)).not.toContain('PAID_')
  },
)

test.each([false, true])(
  'degraded CB collection strips other paid lessons even when the current lesson is free=%s',
  async (free) => {
    ;(getCourseBuilderLesson as jest.Mock).mockResolvedValue({
      title: 'Current lesson',
      free_forever: free,
    })
    ;(getCourseBuilderLessonCourse as jest.Mock).mockResolvedValue({
      id: 'public-course-id',
      slug: 'public-course',
      title: 'Public course',
      type: 'playlist',
      transcript: 'PAID_COURSE_TRANSCRIPT',
      muxPlaybackId: 'PAID_COURSE_PLAYBACK',
      download_url: 'https://example.invalid/PAID_COURSE_DOWNLOAD',
      instructor: {
        full_name: 'Public name',
        transcript: 'PAID_INSTRUCTOR_TRANSCRIPT',
      },
      lessons: [
        {slug: 'current-lesson', title: 'Current lesson', duration: 12},
        {
          id: 'paid-id',
          slug: 'other-paid-lesson',
          title: 'Other lesson',
          duration: 34,
          transcript: 'PAID_NESTED_TRANSCRIPT',
          muxPlaybackId: 'PAID_NESTED_PLAYBACK',
          muxAssetId: 'PAID_NESTED_ASSET',
          download_url: 'https://example.invalid/PAID_NESTED_DOWNLOAD',
          metadata: {transcript: 'PAID_DEEPLY_NESTED_TRANSCRIPT'},
        },
      ],
    })
    const result = await generate('current-lesson')
    expect(result).toMatchObject({
      props: {
        initialLesson: {
          collection: {
            id: 'public-course-id',
            slug: 'public-course',
            title: 'Public course',
            lessons: [
              {slug: 'current-lesson', title: 'Current lesson', duration: 12},
              {
                id: 'paid-id',
                slug: 'other-paid-lesson',
                title: 'Other lesson',
                duration: 34,
              },
            ],
          },
        },
      },
      revalidate: 60,
    })
    expect(JSON.stringify(result)).not.toContain('PAID_')
  },
)

test('only a positively free CB lesson can retain public text and download fields in degraded props', async () => {
  ;(getCourseBuilderLesson as jest.Mock).mockResolvedValue({
    title: 'Free CB title',
    free_forever: true,
    transcript: 'Public free transcript',
    download_url: '/api/lessons/free-cb-shell/download',
  })
  await expect(generate('free-cb-shell')).resolves.toMatchObject({
    props: {
      initialLesson: {
        free_forever: true,
        transcript: 'Public free transcript',
        download_url: '/api/lessons/free-cb-shell/download',
      },
    },
    revalidate: 60,
  })
})

test('an unrelated programming error still fails rather than being hidden as absent metadata', async () => {
  request.mockResolvedValue({
    lesson: {slug: 'bad-cb-data', title: 'Rails title'},
  })
  ;(getCourseBuilderLesson as jest.Mock).mockRejectedValue(
    new Error('Unexpected database adapter error'),
  )
  await expect(generate('bad-cb-data')).rejects.toThrow(
    'Unexpected database adapter error',
  )
})

test('a build makes the first lessons, and the sitemap lists every one of them once', async () => {
  const {paths, fallback} = await getStaticPaths({})
  const built = paths.map((path: any) => path.params.slug)
  const all = hotLessonPaths.canonicalLessons.map(({path}) => path)

  expect(built).toEqual(
    hotLessonPaths.canonicalLessons.slice(0, 200).map(({slug}) => slug),
  )
  // A first visit waits for the whole page.
  expect(fallback).toBe('blocking')

  const fields = await createUrlSet(
    {
      ...sitemapConfig,
      siteUrl: 'https://example.test',
      transform: transformSitemap,
    },
    {
      build: {pages: {}},
      preRender: {
        routes: Object.fromEntries(built.map((s) => [`/lessons/${s}`, {}])),
      },
    },
  )
  const listed = fields
    .map(({loc}: {loc: string}) => loc.replace('https://example.test', ''))
    .filter((path: string) => path.startsWith('/lessons/'))
  expect(listed).toHaveLength(all.length)
  expect(new Set(listed)).toEqual(new Set(all))
})

test('a lesson we could not look up is only a 404 in a build', async () => {
  await expect(generate('not-known-now', 'build')).resolves.toEqual({
    notFound: true,
    revalidate: 60,
  })
  // Next keeps the page it has, and stores nothing when it has none.
  await expect(generate('not-known-now', 'stale')).rejects.toThrow(
    'Lesson metadata sources unavailable',
  )
})

test('a lesson that does not exist is a 404 on a visit too', async () => {
  request.mockRejectedValue({response: {status: 404}})
  await expect(generate('no-such-lesson', 'stale')).resolves.toEqual({
    notFound: true,
    revalidate: 60,
  })
})

test('a lesson without its details is shown on a visit, for a minute, and logged', async () => {
  ;(getCourseBuilderLesson as jest.Mock).mockResolvedValue({title: 'A title'})

  await expect(generate('some-lesson', 'stale')).resolves.toMatchObject({
    props: {initialLesson: {title: 'A title'}},
    revalidate: 60,
  })
  expect(logEvent).toHaveBeenCalledWith(
    'warn',
    'lesson.loadLesson.degraded',
    expect.objectContaining({
      slug: 'some-lesson',
      metadata: expect.objectContaining({graphql_status: 429}),
    }),
    expect.anything(),
  )
})
