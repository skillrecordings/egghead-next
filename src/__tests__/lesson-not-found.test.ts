/**
 * A lesson nobody can find is a 404, on the lesson page and on its embed.
 * A real upstream failure still throws.
 */
const mockLoadLesson = jest.fn()
const mockGetCourseBuilderLesson = jest.fn()
const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})

jest.mock('@/lib/lessons', () => {
  const actual = jest.requireActual('@/lib/lessons')
  return {
    ...actual,
    loadLesson: (...args: unknown[]) => mockLoadLesson(...args),
  }
})
jest.mock('@/lib/get-course-builder-metadata', () => ({
  getCourseBuilderLesson: (...args: unknown[]) =>
    mockGetCourseBuilderLesson(...args),
  getCourseBuilderLessonCourse: jest.fn(),
}))
jest.mock('next/navigation', () => ({notFound: () => mockNotFound()}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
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
jest.mock(
  '@/app/(content)/lessons/[slug]/embed/_components/embed-lesson',
  () => () => null,
)

const notFoundError = () =>
  new Error(
    'Unable to lookup lesson metadata (slug: tools-setup-egghead-audio-gear-to-record-lessons)',
  )

const SLUG = 'tools-setup-egghead-audio-gear-to-record-lessons'

beforeEach(() => {
  mockLoadLesson.mockReset()
  mockGetCourseBuilderLesson.mockReset()
  mockNotFound.mockClear()
  mockGetCourseBuilderLesson.mockResolvedValue(null)
})

describe('isLessonNotFoundError', () => {
  test('matches only the lesson-not-found error', () => {
    const {isLessonNotFoundError} = jest.requireActual('@/lib/lessons')
    expect(isLessonNotFoundError(notFoundError())).toBe(true)
    expect(isLessonNotFoundError(new Error('socket hang up'))).toBe(false)
    expect(isLessonNotFoundError('Unable to lookup lesson metadata')).toBe(
      false,
    )
  })
})

describe('/lessons/[slug] getStaticProps', () => {
  const getStaticProps = () =>
    require('@/pages/lessons/[slug]').getStaticProps as (
      ctx: any,
    ) => Promise<any>

  test('missing lesson returns notFound', async () => {
    mockLoadLesson.mockRejectedValue(notFoundError())
    const result = await getStaticProps()({params: {slug: SLUG}})
    expect(result).toEqual(expect.objectContaining({notFound: true}))
  })

  test('upstream failure still throws', async () => {
    mockLoadLesson.mockRejectedValue(new Error('GraphQL 502 Bad Gateway'))
    await expect(getStaticProps()({params: {slug: SLUG}})).rejects.toThrow(
      'GraphQL 502 Bad Gateway',
    )
  })
})

describe('/lessons/[slug]/embed page', () => {
  const EmbedPage = () =>
    require('@/app/(content)/lessons/[slug]/embed/page').default as (props: {
      params: Promise<{slug: string}>
    }) => Promise<unknown>

  test('missing lesson calls notFound()', async () => {
    mockLoadLesson.mockRejectedValue(notFoundError())
    await expect(
      EmbedPage()({params: Promise.resolve({slug: SLUG})}),
    ).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mockNotFound).toHaveBeenCalledTimes(1)
  })

  test('upstream failure still throws, without notFound()', async () => {
    mockLoadLesson.mockRejectedValue(new Error('ECONNRESET'))
    await expect(
      EmbedPage()({params: Promise.resolve({slug: SLUG})}),
    ).rejects.toThrow('ECONNRESET')
    expect(mockNotFound).not.toHaveBeenCalled()
  })

  test('Course Builder lesson with mux id renders without loadLesson', async () => {
    mockGetCourseBuilderLesson.mockResolvedValue({
      title: 'Audio gear',
      muxPlaybackId: 'mux123',
    })
    await expect(
      EmbedPage()({params: Promise.resolve({slug: SLUG})}),
    ).resolves.toBeTruthy()
    expect(mockLoadLesson).not.toHaveBeenCalled()
  })
})
