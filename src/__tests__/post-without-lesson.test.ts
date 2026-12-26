import {getStaticProps} from '@/pages/[post]'
import {getPost} from '@/lib/posts-query'
import {logEvent} from '@/utils/structured-log'

jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@/lib/posts-query', () => ({
  getPost: jest.fn(),
  getAllPostSlugs: jest.fn(),
  convertToSerializeForNextResponse: (value: unknown) => value ?? null,
}))
jest.mock('@/markdown/serialize-mdx', () => ({
  __esModule: true,
  default: jest.fn(async () => ({})),
}))
jest.mock('next-mdx-remote', () => ({MDXRemote: () => null}))
jest.mock('react-markdown', () => () => null)
jest.mock('@/components/mdx', () => ({}))
jest.mock('@/components/posts/post-player', () => ({PostPlayer: () => null}))
jest.mock('@/components/posts/instructor-profile', () => ({
  InstructorProfile: () => null,
}))
jest.mock('@/components/posts/tag-list', () => ({TagList: () => null}))
jest.mock('@/components/posts/podcast-links', () => ({
  PodcastLinks: () => null,
}))
jest.mock('@/components/posts/powered-by-mux', () => ({
  PoweredByMuxBadge: () => null,
}))
jest.mock('@/components/posts/icons/github-icon', () => ({
  GitHubIcon: () => null,
}))
jest.mock('@/components/tweet-resource', () => () => null)
jest.mock('@/components/copy-resource', () => () => null)
jest.mock('@/components/like-button', () => ({LikeButton: () => null}))
jest.mock('@/components/share-bluesky', () => () => null)
jest.mock('@/utils/analytics', () => ({track: jest.fn()}))
jest.mock('@/components/posts/course-lesson-cta', () => ({
  CourseLessonCta: () => null,
}))
jest.mock('@/components/posts/video-player-overlay', () => () => null)
jest.mock('@/hooks/mux/use-video-player-overlay', () => ({
  VideoPlayerOverlayProvider: () => null,
}))
jest.mock('@/hooks/use-mux-player', () => ({MuxPlayerProvider: () => null}))
jest.mock('@/components/copy-as-prompt-button', () => ({
  CopyAsPromptButton: () => null,
}))

const originalFetch = global.fetch
const fetchRest = jest.fn()

const instructorFor = async (fields: object) => {
  ;(getPost as jest.Mock).mockResolvedValue({
    post: {
      name: 'Post Author',
      image: 'https://image.example/post.png',
      fields,
    },
    tags: [],
  })
  const result: any = await getStaticProps({params: {post: 'a-post'}} as any)
  return result.props.instructor
}

beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = fetchRest
  fetchRest.mockResolvedValue({
    ok: true,
    json: async () => ({
      instructor: {
        full_name: 'Lesson Instructor',
        avatar_64_url: 'https://image.example/instructor.png',
        slug: 'lesson-instructor',
      },
    }),
  })
})

afterAll(() => {
  global.fetch = originalFetch
})

test.each([{}, {eggheadLessonId: null}])(
  "a post with no lesson doesn't ask Rails for one: %p",
  async (fields) => {
    expect(await instructorFor(fields)).toEqual({
      full_name: 'Post Author',
      avatar_url: 'https://image.example/post.png',
    })
    expect(fetchRest).not.toHaveBeenCalled()
  },
)

test("a post with a lesson still shows that lesson's instructor", async () => {
  expect(await instructorFor({eggheadLessonId: 42})).toEqual({
    full_name: 'Lesson Instructor',
    avatar_url: 'https://image.example/instructor.png',
    path: '/q/resources-by-lesson-instructor',
  })
  expect(fetchRest).toHaveBeenCalledTimes(1)
  expect(fetchRest.mock.calls[0][0]).toMatch(/\/api\/v1\/lessons\/42$/)
})

test.each([
  [503, () => fetchRest.mockResolvedValue({ok: false, status: 503})],
  [null, () => fetchRest.mockRejectedValue(new Error('No answer'))],
])(
  'a post whose lesson did not load is shown for a minute, and logged: %p',
  async (status, fail) => {
    fail()
    ;(getPost as jest.Mock).mockResolvedValue({
      post: {name: 'Post Author', image: null, fields: {eggheadLessonId: 42}},
      tags: [],
    })
    const result: any = await getStaticProps({params: {post: 'a-post'}} as any)

    expect(result.revalidate).toBe(60)
    expect(result.props.instructor).toEqual({
      full_name: 'Post Author',
      avatar_url: null,
    })
    expect(logEvent).toHaveBeenCalledTimes(1)
    expect(logEvent).toHaveBeenCalledWith('warn', 'post.lesson.unavailable', {
      slug: 'a-post',
      status,
    })
  },
)
