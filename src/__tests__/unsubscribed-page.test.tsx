/** @jest-environment jsdom */
import * as React from 'react'
import {act, render, screen, waitFor} from '@testing-library/react'
import Unsubscribed, {getServerSideProps} from '@/pages/unsubscribed'

// "You've been unsubscribed" has to be true. Nobody should have to find out from the next mail.
const mockIdentify = jest.fn()
let mockViewer: {opted_out: boolean} | undefined
let mockViewerLoading: boolean
let mockVisitor: {subscriber?: {id: string}; loadingSubscriber: boolean}

jest.mock('@/hooks/use-cio', () => ({
  __esModule: true,
  default: () => mockVisitor,
  cioIdentify: (...args: unknown[]) => mockIdentify(...args),
}))
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: mockViewer, loading: mockViewerLoading}),
}))
jest.mock('@/lib/logging', () => ({withSSRLogging: (run: unknown) => run}))
jest.mock('@/utils/honeycomb-tracer', () => () => ({}))
jest.mock('@/utils/tracing-js/dist/src/index', () => ({
  setupHttpTracing: jest.fn(),
}))

const DONE = /You've been unsubscribed/
const NOT_DONE = /We couldn't unsubscribe you/

beforeEach(() => {
  mockViewer = undefined
  mockViewerLoading = false
  mockIdentify.mockReset()
  mockIdentify.mockResolvedValue({data: {id: 'someone-id'}})
  mockVisitor = {subscriber: {id: 'someone-id'}, loadingSubscriber: false}
})

test.each([
  ['all', {unsubscribed: true}],
  ['All', {unsubscribed: true}],
  ['Course_Announcements', {unsubscribed_from_course_announcements: true}],
])('says so once it is saved: %s', async (from, saved) => {
  let answer: (value: unknown) => void = () => {}
  mockIdentify.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  render(<Unsubscribed from={from} />)

  expect(mockIdentify.mock.calls).toEqual([['someone-id', saved]])
  expect(screen.queryByText(DONE)).toBeNull()

  answer({data: {id: 'someone-id'}})
  expect(await screen.findByText(DONE)).toBeTruthy()
  expect(screen.queryByText(NOT_DONE)).toBeNull()
})

// We don't identify somebody who is signed in and has opted out.
test('says that they already are, when they opted out before', async () => {
  mockVisitor = {loadingSubscriber: false}
  mockViewer = {opted_out: true}
  render(<Unsubscribed from="all" />)

  expect(await screen.findByText(/already unsubscribed/)).toBeTruthy()
  expect(screen.queryByText(NOT_DONE)).toBeNull()
  expect(mockIdentify).not.toHaveBeenCalled()
})

test('waits for the account before it says that it did not work', async () => {
  mockVisitor = {loadingSubscriber: false}
  mockViewerLoading = true
  const {rerender} = render(<Unsubscribed from="all" />)
  expect(screen.queryByText(NOT_DONE)).toBeNull()

  mockViewer = {opted_out: true}
  mockViewerLoading = false
  rerender(<Unsubscribed from="all" />)

  expect(await screen.findByText(/already unsubscribed/)).toBeTruthy()
})

describe('when an answer never comes', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())
  const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms))

  test('says that it did not work, until a late answer says it did', async () => {
    let answer: (value: unknown) => void = () => {}
    mockIdentify.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    render(<Unsubscribed from="all" />)

    await wait(14_000)
    expect(screen.queryByText(NOT_DONE)).toBeNull()
    await wait(1_000)
    expect(screen.queryByText(NOT_DONE)).toBeTruthy()

    await act(async () => answer({data: {id: 'someone-id'}}))
    expect(screen.queryByText(DONE)).toBeTruthy()
    expect(screen.queryByText(NOT_DONE)).toBeNull()
  })

  test('waits just as long for the next list', async () => {
    mockIdentify.mockReturnValue(new Promise(() => {}))
    const {rerender} = render(<Unsubscribed from="react" />)
    await wait(15_000)
    expect(screen.queryByText(NOT_DONE)).toBeTruthy()

    rerender(<Unsubscribed from="angular" />)
    expect(screen.queryByText(NOT_DONE)).toBeNull()
    await wait(15_000)
    expect(screen.queryByText(NOT_DONE)).toBeTruthy()
  })

  test.each(['visitor', 'account'])('does not wait for the %s', async (who) => {
    mockVisitor = {loadingSubscriber: who === 'visitor'}
    mockViewerLoading = who === 'account'
    render(<Unsubscribed from="all" />)

    await wait(15_000)
    expect(screen.queryByText(NOT_DONE)).toBeTruthy()
  })
})

test('starts again for another list', async () => {
  const answers: ((value: unknown) => void)[] = []
  mockIdentify.mockImplementation(
    () => new Promise((resolve) => answers.push(resolve)),
  )
  const {rerender} = render(<Unsubscribed from="react" />)
  rerender(<Unsubscribed from="angular" />)

  // The answer about the first list says nothing about this one.
  await act(async () => answers[0]({data: {id: 'someone-id'}}))
  expect(screen.queryByText(DONE)).toBeNull()

  await act(async () => answers[1]({data: {id: 'someone-id'}}))
  expect(screen.queryByText(/unsubscribed from angular/)).toBeTruthy()

  rerender(<Unsubscribed from="vue" />)
  expect(screen.queryByText(DONE)).toBeNull()
})

test.each([
  [undefined, 'all'],
  ['', 'all'],
  ['react', 'react'],
  [['react', 'angular'], 'react'],
])('takes one list from the address: %p', async (from, list) => {
  const context = {req: {}, res: {}, query: {from}} as any
  expect(await getServerSideProps(context)).toEqual({props: {from: list}})
})

// /confirmed can't undo an opt-out from everything.
test.each([
  ['all', null],
  ['All', null],
  ['react', '/confirmed?to=react'],
])('offers an undo that works: %s', async (from, href) => {
  render(<Unsubscribed from={from} />)
  await screen.findByText(DONE)

  const link = screen.queryByRole('link', {name: 'click here'})
  expect(link?.getAttribute('href') ?? null).toBe(href)
  expect(
    screen.getAllByRole('link', {name: 'support@egghead.io'}),
  ).not.toHaveLength(0)
})

test('says that it did nothing when we do not know who it is', async () => {
  mockVisitor = {loadingSubscriber: true}
  const {rerender} = render(<Unsubscribed from="all" />)
  expect(screen.queryByText(DONE)).toBeNull()
  expect(screen.queryByText(NOT_DONE)).toBeNull()

  mockVisitor = {loadingSubscriber: false}
  rerender(<Unsubscribed from="all" />)

  expect(await screen.findByText(NOT_DONE)).toBeTruthy()
  expect(screen.queryByText(DONE)).toBeNull()
  expect(mockIdentify).not.toHaveBeenCalled()
  expect(
    screen.getByRole('link', {name: 'support@egghead.io'}).getAttribute('href'),
  ).toBe('mailto:support@egghead.io')
})

test.each([
  ['fails', () => Promise.reject(new Error('502'))],
  ['is not confirmed', () => Promise.resolve({data: ''})],
])('says that it did not work when saving %s', async (_what, answer) => {
  mockIdentify.mockImplementation(answer)
  render(<Unsubscribed from="all" />)

  expect(await screen.findByText(NOT_DONE)).toBeTruthy()
  expect(screen.queryByText(DONE)).toBeNull()
  await waitFor(() => expect(mockIdentify).toHaveBeenCalledTimes(1))
})
