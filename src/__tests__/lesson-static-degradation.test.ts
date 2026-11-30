import {getStaticProps} from '@/pages/lessons/[slug]'
import {getGraphQLClient} from '@/utils/configured-graphql-client'
import {getCourseBuilderLesson} from '@/lib/get-course-builder-metadata'
import {getRedis} from '@/lib/upstash-redis'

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
const generate = (slug: string) => getStaticProps({params: {slug}} as any)

beforeEach(() => {
  jest.clearAllMocks()
  misses.clear()
  global.fetch = fetchRest
  ;(getRedis as jest.Mock).mockReturnValue(redis)
  ;(getGraphQLClient as jest.Mock).mockReturnValue({request})
  ;(getCourseBuilderLesson as jest.Mock).mockResolvedValue(null)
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
  const results = await Promise.all(slugs.map(generate))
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
  const recovered = await Promise.all(slugs.map(generate))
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
