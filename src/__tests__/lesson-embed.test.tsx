/**
 * @jest-environment node
 *
 * An embed is on other people's sites, for everyone. Open lessons play there;
 * any other lesson is a link. This runs the real page, loadLesson and Course
 * Builder lookup, with only Rails and the database faked. The fake player prints
 * everything the page hands to the browser.
 */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import LessonEmbedPage from '@/app/(content)/lessons/[slug]/embed/page'

const mockRequest = jest.fn()
jest.mock('@/utils/configured-graphql-client', () => ({
  getGraphQLClient: () => ({request: mockRequest}),
}))
const mockGetConnection = jest.fn()
jest.mock('mysql2/promise', () => ({
  createPool: () => ({getConnection: () => mockGetConnection()}),
}))
jest.mock('@/lib/upstash-redis', () => ({getRedis: () => null}))
jest.mock('@/utils/structured-log', () => ({
  logEvent: jest.fn(),
  timeEvent: (_name: string, _data: unknown, run: () => unknown) => run(),
}))
jest.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))
jest.mock(
  '@/app/(content)/lessons/[slug]/embed/_components/embed-lesson',
  () => (props: unknown) => `PLAYER ${JSON.stringify(props)}`,
)

const realFetch = global.fetch
const RAILS_LESSON = {
  slug: 'some-lesson',
  title: 'Some Lesson',
  transcript: 'every word',
  hls_url: 'https://stream.mux.com/rails-id.m3u8',
  dash_url: 'https://media.example/some-lesson.mpd',
  thumb_url: 'https://image.mux.com/rails-id/thumbnail.png',
}
// A row as Course Builder's database returns it: a post, joined to its video.
const COURSE_BUILDER_LESSON = {
  id: 'post_abc12',
  type: 'post',
  createdById: 'some-user',
  createdAt: new Date('2025-01-01'),
  updatedAt: new Date('2025-01-01'),
  deletedAt: null,
  name: 'Some Instructor',
  image: null,
  fields: {
    title: 'Some Lesson',
    slug: 'some-lesson',
    body: 'every word',
    state: 'published',
    visibility: 'public',
    access: 'pro',
    postType: 'lesson',
    github: 'https://github.example/some-lesson',
  } as Record<string, unknown>,
  video_fields: {
    state: 'ready',
    transcript: 'every word',
    muxAssetId: 'cb-asset',
    muxPlaybackId: 'cb-id',
  },
}
const withFields = (fields: Record<string, unknown>) => ({
  ...COURSE_BUILDER_LESSON,
  fields: {...COURSE_BUILDER_LESSON.fields, ...fields},
})
const LINK = 'href="/lessons/some-lesson"'

const rails = (lesson: Record<string, unknown>) =>
  mockRequest.mockResolvedValue({lesson: {...RAILS_LESSON, ...lesson}})
const railsFails = (status?: number) =>
  mockRequest.mockRejectedValue(
    Object.assign(new Error('failed'), status && {response: {status}}),
  )
const courseBuilder = (row: typeof COURSE_BUILDER_LESSON | null) =>
  mockGetConnection.mockResolvedValue({
    execute: async (sql: string) => [
      row && sql.includes('video_fields')
        ? [
            {
              ...row,
              fields: JSON.stringify(row.fields),
              video_fields: JSON.stringify(row.video_fields),
            },
          ]
        : [],
    ],
    release: () => {},
  })

const embed = async () =>
  renderToStaticMarkup(
    await LessonEmbedPage({params: Promise.resolve({slug: 'some-lesson'})}),
  ).replaceAll('&quot;', '"')

const expectOnlyALink = (html: string) => {
  expect(html).toContain(LINK)
  expect(html).toContain('Watch this lesson on egghead')
  expect(html).not.toMatch(/PLAYER|rails-id|cb-id|cb-asset|m3u8|mpd|every word/)
}
const expectOnlyThePlayer = (html: string, muxPlaybackId: string) => {
  const props = {
    initialLesson: {slug: 'some-lesson', title: 'Some Lesson', muxPlaybackId},
  }
  expect(html).toContain(`PLAYER ${JSON.stringify(props)}`)
  expect(html).not.toContain(LINK)
}

beforeEach(() => {
  jest.resetAllMocks()
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(console, level).mockImplementation(() => {})
  }
  process.env.COURSE_BUILDER_DATABASE_URL = 'mysql://database.example/cb'
  global.fetch = jest.fn(async () => new Response('', {status: 503})) as any
})
afterAll(() => {
  global.fetch = realFetch
  delete process.env.COURSE_BUILDER_DATABASE_URL
})

describe.each([
  ['with its video in Course Builder', COURSE_BUILDER_LESSON, 'cb-id'],
  ['with its video in Rails only', null, 'rails-id'],
])('a lesson %s', (_name, courseBuilderLesson, id) => {
  beforeEach(() => courseBuilder(courseBuilderLesson))

  test.each([
    {is_pro_content: false, free_forever: false},
    {is_pro_content: false, free_forever: true},
    {is_pro_content: true, free_forever: true},
  ])('plays inline when it is open: %p', async (access) => {
    rails(access)
    expectOnlyThePlayer(await embed(), id)
  })

  test('is a link when it is paid', async () => {
    rails({is_pro_content: true, free_forever: false})
    expectOnlyALink(await embed())
  })

  test.each([{}, {is_pro_content: null, free_forever: null}])(
    'is a link when Rails does not say: %p',
    async (access) => {
      rails(access)
      expectOnlyALink(await embed())
    },
  )
})

describe('when Rails says a lesson is paid', () => {
  beforeEach(() => rails({is_pro_content: true, free_forever: false}))

  test('Course Builder marking it free opens it', async () => {
    courseBuilder(withFields({access: 'free'}))
    expectOnlyThePlayer(await embed(), 'cb-id')
  })

  test.each([
    {access: 'pro'},
    {access: 'public'},
    {access: 'FREE'},
    {access: true},
    {access: null},
    {access: undefined},
    {is_pro_content: false},
    {free_forever: true},
    {freeForever: true},
  ])('nothing else in Course Builder opens it: %p', async (fields) => {
    courseBuilder(withFields(fields))
    expectOnlyALink(await embed())
  })
})

describe('a lesson only Course Builder knows', () => {
  beforeEach(() => railsFails(404))

  test('plays inline when Course Builder says it is free', async () => {
    courseBuilder(withFields({access: 'free'}))
    expectOnlyThePlayer(await embed(), 'cb-id')
  })

  test('is a link otherwise', async () => {
    courseBuilder(COURSE_BUILDER_LESSON)
    expectOnlyALink(await embed())
  })
})

test('a lesson neither knows is a 404', async () => {
  railsFails(404)
  courseBuilder(null)
  await expect(embed()).rejects.toThrow('NEXT_NOT_FOUND')
})

describe('when Course Builder is down', () => {
  beforeEach(() => {
    mockGetConnection.mockRejectedValue(new Error('connect ETIMEDOUT'))
  })

  test('an open lesson plays from Rails', async () => {
    rails({is_pro_content: false})
    expectOnlyThePlayer(await embed(), 'rails-id')
    expect(mockGetConnection).toHaveBeenCalled()
  })

  test('a paid lesson is still a link', async () => {
    rails({is_pro_content: true})
    expectOnlyALink(await embed())
  })
})

describe('when Rails is down', () => {
  // A 200 here is GraphQL errors, and undefined is a network failure.
  test.each([200, 403, 429, 502, undefined])(
    'throws, so the last good page stays up: %p',
    async (status) => {
      railsFails(status)
      courseBuilder(COURSE_BUILDER_LESSON)
      await expect(embed()).rejects.toThrow(
        'Lesson metadata sources unavailable',
      )
    },
  )

  test('a lesson Course Builder says is free still plays', async () => {
    railsFails(502)
    courseBuilder(withFields({access: 'free'}))
    expectOnlyThePlayer(await embed(), 'cb-id')
  })
})

test('an open lesson without a video we can play is a link, not a blank page', async () => {
  rails({is_pro_content: false, hls_url: null})
  courseBuilder(null)
  expectOnlyALink(await embed())
})
