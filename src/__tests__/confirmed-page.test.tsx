/** @jest-environment jsdom */
import * as React from 'react'
import {act, render, screen} from '@testing-library/react'
import Confirmed, {getServerSideProps} from '@/pages/confirmed'

const mockIdentify = jest.fn()
let mockVisitor: {
  subscriber?: {id: string; email?: string}
  loadingSubscriber: boolean
}

jest.mock('@/hooks/use-cio', () => ({
  __esModule: true,
  default: () => mockVisitor,
  cioIdentify: (...args: unknown[]) => mockIdentify(...args),
}))
jest.mock('@/lib/logging', () => ({withSSRLogging: (run: unknown) => run}))
jest.mock('@/utils/honeycomb-tracer', () => () => ({}))
jest.mock('@/utils/tracing-js/dist/src/index', () => ({
  setupHttpTracing: jest.fn(),
}))

beforeEach(() => {
  mockIdentify.mockReset().mockResolvedValue({data: {id: 'someone-id'}})
  mockVisitor = {
    subscriber: {id: 'someone-id', email: 'someone@example.com'},
    loadingSubscriber: false,
  }
})

const heading = () => screen.queryByRole('heading')?.textContent
const open = (to: string) => act(async () => void render(<Confirmed to={to} />))

const YES = "You've confirmed your subscription to emails."
const NO = "We couldn't confirm that these emails are back on."

test.each([
  ['online_presence', 'unsubscribed_from_online_presence'],
  [' Online_Presence', 'unsubscribed_from_online_presence'],
])('switches them back on: %p', async (to, field) => {
  await open(to)
  expect(mockIdentify.mock.calls).toEqual([['someone-id', {[field]: false}]])
  expect(heading()).toBe(YES)
})

test('says nothing until it is saved', async () => {
  let save: (value: unknown) => void = () => {}
  mockIdentify.mockReturnValue(new Promise((resolve) => (save = resolve)))
  await open('online_presence')
  expect(heading()).toBeUndefined()

  await act(async () => save({data: {id: 'someone-id'}}))
  expect(heading()).toBe(YES)
})

test('says so when it was not saved', async () => {
  mockIdentify.mockRejectedValue(new Error('502'))
  await open('online_presence')
  expect(heading()).toBe(NO)
})

describe('when an answer takes long', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  test('says that it did not work, until a late answer says it did', async () => {
    let save: (value: unknown) => void = () => {}
    mockIdentify.mockReturnValue(new Promise((resolve) => (save = resolve)))
    await open('online_presence')
    await act(async () => void jest.advanceTimersByTime(14_000))
    expect(heading()).toBeUndefined()
    await act(async () => void jest.advanceTimersByTime(1_000))
    expect(heading()).toBe(NO)

    await act(async () => save({data: {id: 'someone-id'}}))
    expect(heading()).toBe(YES)
  })
})

test('starts again for another list', async () => {
  let page: ReturnType<typeof render>
  await act(
    async () => void (page = render(<Confirmed to="online_presence" />)),
  )
  expect(heading()).toBe(YES)
  await act(async () => page.rerender(<Confirmed to="genai" />))
  expect(heading()).toBe(NO)
})

test('says so when the answer has nobody in it', async () => {
  mockIdentify.mockResolvedValue({data: ''})
  await open('online_presence')
  expect(heading()).toBe(NO)
})

// It can't tell which of our newsletters somebody had. And only the button in
// our own emails takes back a no to everything, because that needs a click.
test.each(['all', 'All', 'all-email', 'genai', 'trazf'])(
  'changes nothing for %s',
  async (to) => {
    await open(to)
    expect(heading()).toBe(NO)
    expect(mockIdentify).not.toHaveBeenCalled()
  },
)

// Signing in wouldn't help them.
test.each(['all', 'genai'])('asks nobody to sign in for %s', async (to) => {
  mockVisitor = {loadingSubscriber: false}
  await open(to)
  expect(heading()).toBe(NO)
})

test('asks a visitor without a login to sign in', async () => {
  mockVisitor = {subscriber: {id: 'someone-id'}, loadingSubscriber: false}
  await open('online_presence')
  expect(heading()).toBe('Log in to re-subscribe to emails.')
  expect(mockIdentify).not.toHaveBeenCalled()
})

test.each([
  [undefined, 'all'],
  ['genai', 'genai'],
  [['genai', 'devlog'], 'genai'],
])('takes one list from the address: %p', async (to, list) => {
  const context = {req: {}, res: {}, query: {to}} as any
  expect(await getServerSideProps(context)).toEqual({props: {to: list}})
})
