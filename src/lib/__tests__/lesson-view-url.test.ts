import {
  isGraphQL403,
  loadLesson,
  loadLessonViewUrl,
  toSharedLessonPayload,
} from '../lessons'
import * as structuredLog from '@/utils/structured-log'
import {ClientError} from 'graphql-request'
import {parse, type SelectionSetNode} from 'graphql'
import {
  getCourseBuilderLesson,
  getCourseBuilderLessonCourse,
  type CourseBuilderLessonCourse,
  type CourseBuilderLessonData,
} from '@/lib/get-course-builder-metadata'

const mockRequest = jest.fn()
const mockGetGraphQLClient = jest.fn((..._args: any[]) => ({
  request: mockRequest,
}))

jest.mock('@/utils/configured-graphql-client', () => ({
  getGraphQLClient: (...args: any[]) => mockGetGraphQLClient(...args),
}))
jest.mock('@/lib/get-course-builder-metadata', () => ({
  getCourseBuilderLesson: jest.fn(async () => null),
  getCourseBuilderLessonCourse: jest.fn(async () => null),
}))
jest.mock('@/lib/lesson-comments', () => ({
  loadLessonComments: jest.fn(async () => []),
}))
jest.mock('@/lib/upstash-redis', () => ({getRedis: () => null}))

const VIEW_URL = 'https://rails.example/api/v1/lessons/some-lesson/views'
const TEST_TOKEN = 'test-token-not-real'

const SHARED_KEY_PATHS = [
  'code_url',
  'collection',
  'collection.id',
  'collection.lessons',
  'collection.lessons[].completed',
  'collection.lessons[].duration',
  'collection.lessons[].path',
  'collection.lessons[].slug',
  'collection.lessons[].thumb_url',
  'collection.lessons[].title',
  'collection.lessons[].type',
  'collection.path',
  'collection.slug',
  'collection.square_cover_480_url',
  'collection.title',
  'collection.type',
  'comments',
  'completed',
  'created_at',
  'dash_url',
  'description',
  'download_url',
  'duration',
  'free_forever',
  'hls_url',
  'http_url',
  'icon_url',
  'id',
  'instructor',
  'instructor.avatar_64_url',
  'instructor.full_name',
  'instructor.slug',
  'instructor.twitter',
  'is_pro_content',
  'lesson_view_url',
  'ogImage',
  'path',
  'primary_tag',
  'primary_tag.http_url',
  'primary_tag.image_url',
  'primary_tag.label',
  'primary_tag.name',
  'published_at',
  'repo_url',
  'slug',
  'staff_notes_url',
  'state',
  'subtitles_url',
  'tags',
  'tags[].http_url',
  'tags[].image_url',
  'tags[].label',
  'tags[].name',
  'thumb_url',
  'title',
  'transcript',
  'transcript_url',
  'updated_at',
]

/** Every key in a value at any depth, like `collection.lessons[].slug`. */
const keyPaths = (value: unknown): string[] => {
  const paths = new Set<string>()
  const walk = (inside: unknown, path: string) => {
    if (Array.isArray(inside)) {
      inside.forEach((item) => walk(item, `${path}[]`))
    } else if (inside && typeof inside === 'object') {
      for (const [key, nested] of Object.entries(inside)) {
        const nestedPath = path ? `${path}.${key}` : key
        paths.add(nestedPath)
        walk(nested, nestedPath)
      }
    }
  }
  walk(value, '')
  return [...paths].sort()
}

/** An answer with every field a query asks for. */
const answerEveryField = (query: string) => {
  const root: Record<string, any> = {}
  const fill = (selections: SelectionSetNode, inside: Record<string, any>) => {
    for (const selection of selections.selections) {
      if (selection.kind === 'InlineFragment') {
        fill(selection.selectionSet, inside)
      } else if (selection.kind === 'Field') {
        const key = selection.alias?.value ?? selection.name.value
        if (selection.selectionSet) {
          fill(selection.selectionSet, (inside[key] ??= {}))
        } else {
          inside[key] = `${key} value`
        }
      } else {
        throw new Error('Teach this helper about named fragments first.')
      }
    }
  }
  for (const definition of parse(query).definitions) {
    if (definition.kind !== 'OperationDefinition') {
      throw new Error('Teach this helper about named fragments first.')
    }
    fill(definition.selectionSet, root)
  }
  return root
}

let logSpy: jest.SpyInstance

beforeEach(() => {
  mockRequest.mockReset()
  mockGetGraphQLClient.mockClear()
  logSpy = jest.spyOn(structuredLog, 'logEvent')
})

afterEach(() => {
  logSpy.mockRestore()
})

const viewUrlLogs = () =>
  logSpy.mock.calls.filter(
    ([, event]) => event === 'lesson.loadLessonViewUrl.result',
  )

// graphql-request's real error type, shaped as it is thrown for a non-2xx
// Rails response (status on `response.status`).
const railsError = (status: number, message?: string) =>
  new ClientError(
    {
      status,
      ...(message ? {errors: [{message}]} : {}),
    } as any,
    {query: 'query getLessonViewUrl', variables: {slug: 'some-lesson'}},
  )

describe('loadLessonViewUrl outcomes', () => {
  test.each([
    [
      'granted',
      'info',
      () =>
        mockRequest.mockResolvedValue({lesson: {lesson_view_url: VIEW_URL}}),
    ],
    [
      'withheld',
      'info',
      () => mockRequest.mockResolvedValue({lesson: {lesson_view_url: null}}),
    ],
    [
      'forbidden',
      'info',
      () => mockRequest.mockRejectedValue(railsError(403, 'Not authorized')),
    ],
    [
      'forbidden',
      'info',
      // no GraphQL errors body: graphql-request falls back to "Code: 403"
      () => mockRequest.mockRejectedValue(railsError(403)),
    ],
    [
      'unauthenticated',
      'info',
      () => mockRequest.mockRejectedValue(railsError(401, 'Token expired')),
    ],
    [
      'error',
      'warn',
      () => mockRequest.mockRejectedValue(railsError(500, 'boom')),
    ],
    [
      'error',
      'warn',
      () => mockRequest.mockRejectedValue(new Error('socket hang up')),
    ],
  ])(
    '%s is logged at %s level with an outcome field',
    async (outcome, level, arrange) => {
      arrange()
      await loadLessonViewUrl('some-lesson', TEST_TOKEN)
      const logs = viewUrlLogs()
      expect(logs).toHaveLength(1)
      expect(logs[0][0]).toBe(level)
      expect(logs[0][2]).toMatchObject({slug: 'some-lesson', outcome})
    },
  )

  test('anonymous is logged as an expected outcome', async () => {
    await loadLessonViewUrl('some-lesson')
    expect(viewUrlLogs()[0][0]).toBe('info')
    expect(viewUrlLogs()[0][2]).toMatchObject({outcome: 'anonymous'})
  })

  test('error logs carry the status, never the raw request', async () => {
    mockRequest.mockRejectedValue(railsError(500, 'boom'))
    await loadLessonViewUrl('some-lesson', TEST_TOKEN)
    const data = viewUrlLogs()[0][2]
    expect(data).toMatchObject({status: 500})
    expect(JSON.stringify(data)).not.toContain('getLessonViewUrl')
  })

  test('only real failures are warn-level', async () => {
    mockRequest.mockRejectedValue(railsError(403, 'Not authorized'))
    await loadLessonViewUrl('some-lesson', TEST_TOKEN)
    expect(logSpy.mock.calls.some(([level]) => level === 'warn')).toBe(false)
  })
})

describe('loadLessonViewUrl', () => {
  test('anonymous: returns null without calling Rails', async () => {
    await expect(loadLessonViewUrl('some-lesson')).resolves.toBeNull()
    expect(mockGetGraphQLClient).not.toHaveBeenCalled()
    expect(mockRequest).not.toHaveBeenCalled()
  })

  test('signed in: asks Rails as the viewer and returns the URL', async () => {
    mockRequest.mockResolvedValue({lesson: {lesson_view_url: VIEW_URL}})

    await expect(loadLessonViewUrl('some-lesson', TEST_TOKEN)).resolves.toBe(
      VIEW_URL,
    )
    expect(mockGetGraphQLClient).toHaveBeenCalledWith(TEST_TOKEN, {
      allowStoredTokenFallback: false,
    })
    expect(mockRequest.mock.calls[0][0]).toContain('lesson_view_url')
    expect(mockRequest.mock.calls[0][1]).toEqual({slug: 'some-lesson'})
  })

  test('Rails withholds the URL (ability check): returns null', async () => {
    mockRequest.mockResolvedValue({lesson: {lesson_view_url: null}})
    await expect(
      loadLessonViewUrl('some-lesson', TEST_TOKEN),
    ).resolves.toBeNull()
  })

  test('Rails error: returns null instead of throwing', async () => {
    mockRequest.mockRejectedValue(new Error('Code: 500'))
    await expect(
      loadLessonViewUrl('some-lesson', TEST_TOKEN),
    ).resolves.toBeNull()
  })
})

describe('shared lesson payload', () => {
  test('toSharedLessonPayload strips lesson_view_url', () => {
    const shared = toSharedLessonPayload({
      slug: 'some-lesson',
      title: 'Some Lesson',
      lesson_view_url: VIEW_URL,
    })
    expect(shared.lesson_view_url).toBeNull()
    expect(shared.title).toBe('Some Lesson')
  })

  test('toSharedLessonPayload removes a complete_url too', () => {
    const shared: any = toSharedLessonPayload({
      slug: 'some-lesson',
      lesson_view_url: VIEW_URL,
      complete_url: `${VIEW_URL}/1/complete`,
    })
    expect('complete_url' in shared).toBe(false)
    expect(shared.lesson_view_url).toBeNull()
  })

  const answer = {
    slug: 'some-lesson',
    title: 'Some Lesson',
    free_forever: false,
    completed: true,
    hls_url: 'https://media.example/some-lesson.m3u8',
    dash_url: 'https://media.example/some-lesson.mpd',
    download_url: 'https://rails.example/some-lesson/signed_download',
    collection: {
      slug: 'some-course',
      lessons: [{slug: 'some-lesson', title: 'Some Lesson', completed: true}],
    },
  }

  test("a paid lesson's payload has nobody's streams, download or progress, even if Rails sends them", () => {
    expect(toSharedLessonPayload(answer)).toEqual({
      slug: 'some-lesson',
      title: 'Some Lesson',
      free_forever: false,
      completed: false,
      hls_url: null,
      dash_url: null,
      download_url: null,
      lesson_view_url: null,
      collection: {
        slug: 'some-course',
        lessons: [
          {slug: 'some-lesson', title: 'Some Lesson', completed: false},
        ],
      },
    })
  })

  test.each([
    {free_forever: true},
    {free_forever: false, is_pro_content: false},
  ])('an open lesson keeps its streams, without progress: %p', (open) => {
    const shared = toSharedLessonPayload({...answer, ...open})
    expect([shared.hls_url, shared.dash_url]).toEqual([
      answer.hls_url,
      answer.dash_url,
    ])
    expect(shared.completed).toBe(false)
  })

  test.each([{is_pro_content: true}, {is_pro_content: null}, {}])(
    "a lesson we don't know is open loses its streams: %p",
    (flags) => {
      const {free_forever: _free, ...unmarked} = answer
      const shared: any = toSharedLessonPayload({...unmarked, ...flags})
      expect([shared.hls_url, shared.dash_url]).toEqual([null, null])
    },
  )

  const onMux = {
    ...answer,
    muxPlaybackId: 'a-playback-id',
    thumb_url: 'https://image.mux.com/a-playback-id/thumbnail.png',
  }

  test.each([
    {is_pro_content: false, free_forever: false},
    {is_pro_content: true, free_forever: true},
  ])('an open lesson keeps its playback id: %p', (open) => {
    expect(toSharedLessonPayload({...onMux, ...open})).toMatchObject({
      hls_url: answer.hls_url,
      dash_url: answer.dash_url,
      muxPlaybackId: onMux.muxPlaybackId,
      thumb_url: onMux.thumb_url,
    })
  })

  test("a paid lesson's playback id is nowhere in the page", () => {
    const shared = toSharedLessonPayload({...onMux, is_pro_content: true})
    expect(JSON.stringify(shared)).not.toContain('a-playback-id')
  })

  test("nor is another lesson's, in the course list", () => {
    const [first] = answer.collection.lessons
    const thumb_url = 'https://res.cloudinary.example/some-lesson.png'
    const shared = toSharedLessonPayload({
      ...answer,
      is_pro_content: false,
      collection: {
        ...answer.collection,
        lessons: [
          {...first, thumb_url: onMux.thumb_url},
          {...first, thumb_url},
        ],
      },
    })
    expect(shared.collection.lessons.map((item) => item.thumb_url)).toEqual([
      null,
      thumb_url,
    ])
  })

  test('the shared page asks Rails whether a lesson is Pro', async () => {
    mockRequest.mockResolvedValue({lesson: {...answer, is_pro_content: false}})
    const lesson = await loadLesson('some-lesson')

    expect(mockRequest.mock.calls[0][0]).toMatch(/\bis_pro_content\b/)
    expect(toSharedLessonPayload(lesson as any).hls_url).toBe(answer.hls_url)
  })

  test('a talk goes by the same rule', () => {
    const talk = {...answer, slug: 'some-talk', path: '/talks/some-talk'}
    const streams = (is_pro_content: boolean) => {
      const shared = toSharedLessonPayload({...talk, is_pro_content})
      return [shared.hls_url, shared.dash_url]
    }

    expect(streams(false)).toEqual([talk.hls_url, talk.dash_url])
    expect(streams(true)).toEqual([null, null])
  })

  // Every visitor gets these. If you add a field to the query or to what Course
  // Builder sends, this fails until you've decided whether it's the same for
  // everyone. If it isn't, strip it.
  test('the shared page carries only fields someone has looked at', async () => {
    mockRequest.mockImplementation(async (query: string) => {
      const {lesson} = answerEveryField(query)
      lesson.tags = [lesson.tags]
      lesson.collection.lessons = [lesson.collection.lessons]
      return {lesson}
    })
    const railsOnly = toSharedLessonPayload(
      (await loadLesson('some-lesson')) as any,
    )

    expect(keyPaths(railsOnly)).toEqual(SHARED_KEY_PATHS)
    expect(railsOnly).toMatchObject({
      completed: false,
      collection: {lessons: [{completed: false}]},
      dash_url: null,
      download_url: null,
      hls_url: null,
      lesson_view_url: null,
    })

    jest.mocked(getCourseBuilderLesson).mockResolvedValueOnce({
      title: 'title',
      description: 'description',
      transcript: 'transcript',
      repo_url: 'repo_url',
      muxAssetId: 'an-asset-id',
      muxPlaybackId: 'a-playback-id',
      download_url: '/api/lessons/some-lesson/download',
      free_forever: true,
    } satisfies Required<CourseBuilderLessonData>)
    jest.mocked(getCourseBuilderLessonCourse).mockResolvedValueOnce({
      id: 'id',
      type: 'playlist',
      title: 'title',
      slug: 'some-course',
      path: 'path',
      square_cover_480_url: 'square_cover_480_url',
      lessons: [
        {
          slug: 'some-lesson',
          type: 'lesson',
          path: 'path',
          title: 'title',
          duration: 1,
          thumb_url: 'thumb_url',
        },
      ],
    } satisfies Required<CourseBuilderLessonCourse>)
    const withCourseBuilder = toSharedLessonPayload(
      (await loadLesson('some-lesson')) as any,
    )

    expect(withCourseBuilder.collection.slug).toBe('some-course')
    // Course Builder doesn't track progress.
    expect(keyPaths(withCourseBuilder)).toEqual(
      SHARED_KEY_PATHS.filter(
        (path) => path !== 'collection.lessons[].completed',
      ),
    )
    expect(JSON.stringify(withCourseBuilder)).not.toMatch(
      /a-playback-id|an-asset-id/,
    )
  })

  test("a download link that isn't text is dropped, not thrown on", () => {
    const download_url: any = {url: 'https://rails.example/signed_download'}
    expect(
      toSharedLessonPayload({...answer, download_url}).download_url,
    ).toBeNull()
  })

  test('our own download route stays, because it checks membership', () => {
    const download_url = '/api/lessons/some-lesson/download'
    expect(toSharedLessonPayload({...answer, download_url}).download_url).toBe(
      download_url,
    )
  })

  test('the static/shared loadLesson path never sends a viewer token', async () => {
    mockRequest.mockResolvedValue({
      lesson: {
        slug: 'some-lesson',
        title: 'Some Lesson',
        path: '/lessons/some-lesson',
        lesson_view_url: null,
      },
    })

    // getStaticProps calls loadLesson with useAuth = false; a token must be
    // dropped.
    await loadLesson(
      'some-lesson',
      TEST_TOKEN,
      false,
      {},
      {
        includeComments: false,
        allowRuntimeCaches: false,
      },
    )

    expect(mockGetGraphQLClient).toHaveBeenCalled()
    for (const call of mockGetGraphQLClient.mock.calls) {
      expect(call[0]).toBeUndefined()
    }
  })
})

describe('isGraphQL403 (shared with the lesson router)', () => {
  test('reads the status from a real ClientError', () => {
    expect(isGraphQL403(railsError(403, 'Not authorized'))).toBe(true)
    expect(isGraphQL403(railsError(401, 'Token expired'))).toBe(false)
    expect(isGraphQL403(railsError(404, 'Not found'))).toBe(false)
  })

  test('falls back to the "Code: 403" message form', () => {
    expect(isGraphQL403(new Error('GraphQL Error (Code: 403)'))).toBe(true)
    expect(isGraphQL403(new Error('socket hang up'))).toBe(false)
    expect(isGraphQL403(undefined)).toBe(false)
  })
})
