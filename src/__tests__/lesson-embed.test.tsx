/**
 * @jest-environment node
 *
 * An embed is on other people's sites, for everyone. Open lessons play there;
 * any other lesson is a link. This runs the real page and the real loadLesson,
 * with Rails and Course Builder faked. The fake player prints everything the
 * page hands to the browser.
 */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {getCourseBuilderLesson} from '@/lib/get-course-builder-metadata'
import LessonEmbedPage from '@/app/(content)/lessons/[slug]/embed/page'

const mockRequest = jest.fn()
jest.mock('@/utils/configured-graphql-client', () => ({
  getGraphQLClient: () => ({request: mockRequest}),
}))
jest.mock('@/lib/get-course-builder-metadata', () => ({
  getCourseBuilderLesson: jest.fn(),
  getCourseBuilderLessonCourse: jest.fn(),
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
const COURSE_BUILDER_LESSON = {
  title: 'Some Lesson',
  muxPlaybackId: 'cb-id',
  muxAssetId: 'cb-asset',
}
const LINK = 'href="/lessons/some-lesson"'

const rails = (lesson: Record<string, unknown>) =>
  mockRequest.mockResolvedValue({lesson: {...RAILS_LESSON, ...lesson}})
const railsFails = (status: number) =>
  mockRequest.mockRejectedValue(
    Object.assign(new Error('failed'), {response: {status}}),
  )
const courseBuilder = (lesson: object | null) =>
  jest.mocked(getCourseBuilderLesson).mockResolvedValue(lesson as any)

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
  global.fetch = jest.fn(async () => new Response('', {status: 503})) as any
})
afterAll(() => {
  global.fetch = realFetch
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

describe('a lesson only Course Builder knows', () => {
  beforeEach(() => railsFails(404))

  test('plays inline when Course Builder says it is free', async () => {
    courseBuilder({...COURSE_BUILDER_LESSON, free_forever: true})
    expectOnlyThePlayer(await embed(), 'cb-id')
  })

  test('is a link otherwise', async () => {
    courseBuilder(COURSE_BUILDER_LESSON)
    expectOnlyALink(await embed())
  })
})

describe('when Rails is down', () => {
  test.each([403, 429, 502])(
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
    courseBuilder({...COURSE_BUILDER_LESSON, free_forever: true})
    expectOnlyThePlayer(await embed(), 'cb-id')
  })
})

test('is a link when Rails is up but cannot answer for this lesson', async () => {
  railsFails(200)
  courseBuilder(COURSE_BUILDER_LESSON)
  expectOnlyALink(await embed())
})

test('an open lesson without a video we can play is a link, not a blank page', async () => {
  rails({is_pro_content: false, hls_url: null})
  courseBuilder(null)
  expectOnlyALink(await embed())
})
