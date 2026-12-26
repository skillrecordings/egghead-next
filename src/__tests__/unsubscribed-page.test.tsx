/** @jest-environment jsdom */
import * as React from 'react'
import {act, fireEvent, render, screen} from '@testing-library/react'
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

const SAVED = {data: {id: 'someone-id'}}
const EVERYTHING = ['someone-id', {unsubscribed: true}]

let answers: {save: (value: unknown) => void; fail: (error: Error) => void}[]

beforeEach(() => {
  mockViewer = undefined
  mockViewerLoading = false
  mockVisitor = {subscriber: {id: 'someone-id'}, loadingSubscriber: false}
  answers = []
  mockIdentify.mockReset()
  mockIdentify.mockImplementation(
    () => new Promise((save, fail) => answers.push({save, fail})),
  )
})

const heading = () => screen.queryByRole('heading')?.textContent
const button = () => screen.queryByRole('button') as HTMLButtonElement | null
const answer = (index: number, value: unknown = SAVED) =>
  act(async () => answers[index].save(value))
const fail = (index: number) =>
  act(async () => answers[index].fail(new Error('502')))

const ALL = "You've been unsubscribed from all emails."
const TRY_AGAIN = "That didn't work. Please try again."
const ASK = 'Do you want to stop all egghead emails?'
const NOBODY = "We couldn't unsubscribe you here."

describe('a link for everything', () => {
  test.each(['all', 'All'])('says so once it is saved: %s', async (from) => {
    render(<Unsubscribed from={from} />)
    expect(mockIdentify.mock.calls).toEqual([EVERYTHING])
    expect(heading()).toBeUndefined()

    await answer(0)
    expect(heading()).toBe(ALL)
    // /confirmed can't undo an opt-out from everything.
    expect(screen.queryByRole('link', {name: 'click here'})).toBeNull()
    expect(button()).toBeNull()
  })

  test('can be tried again', async () => {
    render(<Unsubscribed from="all" />)
    await fail(0)
    expect(heading()).toBe(TRY_AGAIN)

    fireEvent.click(button()!)
    expect(button()!.disabled).toBe(true)
    await fail(1)
    expect(heading()).toBe(TRY_AGAIN)

    fireEvent.click(button()!)
    await answer(2)
    expect(heading()).toBe(ALL)
    expect(mockIdentify.mock.calls).toEqual([
      EVERYTHING,
      EVERYTHING,
      EVERYTHING,
    ])
  })

  test('did not work when the answer has nobody in it', async () => {
    render(<Unsubscribed from="all" />)
    await answer(0, {data: ''})
    expect(heading()).toBe(TRY_AGAIN)
  })
})

describe('a link for a list you leave with one click', () => {
  test('says so once it is saved, with a way back', async () => {
    render(<Unsubscribed from="Online_Presence" />)
    expect(mockIdentify.mock.calls).toEqual([
      ['someone-id', {unsubscribed_from_online_presence: true}],
    ])
    expect(heading()).toBeUndefined()

    await answer(0)
    expect(heading()).toBe(
      "You've been unsubscribed from Online_Presence emails.",
    )
    expect(
      screen.getByRole('link', {name: 'click here'}).getAttribute('href'),
    ).toBe('/confirmed?to=Online_Presence')
  })

  test('can go on to everything', async () => {
    render(<Unsubscribed from="online_presence" />)
    await answer(0)
    fireEvent.click(button()!)
    expect(heading()).toMatch(/online_presence/)
    await answer(1)

    expect(heading()).toBe(ALL)
    expect(mockIdentify.mock.calls[1]).toEqual(EVERYTHING)
  })

  test('says that it did not work', async () => {
    render(<Unsubscribed from="online_presence" />)
    await fail(0)
    expect(heading()).toBe(TRY_AGAIN)
  })
})

test('for another list it offers to leave everything', async () => {
  render(<Unsubscribed from="genai" />)
  expect(mockIdentify.mock.calls).toEqual([
    ['someone-id', {unsubscribed_from_genai: true}],
  ])
  await answer(0)
  expect(heading()).toBe(ASK)

  fireEvent.click(button()!)
  await answer(1)
  expect(heading()).toBe(ALL)
  expect(mockIdentify.mock.calls[1]).toEqual(EVERYTHING)
})

// Mail scanners open links, and some of them scramble the name.
test.each(['trazf', 'constructor', '../x'])(
  'a name we do not know changes nothing until the click: %s',
  async (from) => {
    render(<Unsubscribed from={from} />)
    expect(heading()).toBe(ASK)
    expect(mockIdentify).not.toHaveBeenCalled()

    fireEvent.click(button()!)
    expect(mockIdentify.mock.calls).toEqual([EVERYTHING])
    await answer(0)
    expect(heading()).toBe(ALL)
  },
)

describe('a visitor we do not know', () => {
  beforeEach(() => (mockVisitor = {loadingSubscriber: false}))

  test.each(['all', 'online_presence', 'trazf'])(
    'hears that nothing happened: %s',
    (from) => {
      mockVisitor = {loadingSubscriber: true}
      const {rerender} = render(<Unsubscribed from={from} />)
      expect(heading()).toBeUndefined()

      mockVisitor = {loadingSubscriber: false}
      rerender(<Unsubscribed from={from} />)
      expect(heading()).toBe(NOBODY)
      expect(button()).toBeNull()
      expect(
        screen
          .getByRole('link', {name: 'support@egghead.io'})
          .getAttribute('href'),
      ).toBe('mailto:support@egghead.io')
      expect(mockIdentify).not.toHaveBeenCalled()
    },
  )

  // We don't identify somebody who is signed in and has opted out.
  test('hears that they already are, once their account is there', () => {
    mockViewerLoading = true
    const {rerender} = render(<Unsubscribed from="all" />)
    expect(heading()).toBeUndefined()

    mockViewer = {opted_out: true}
    mockViewerLoading = false
    rerender(<Unsubscribed from="all" />)
    expect(heading()).toBe("You're already unsubscribed from all emails.")
    expect(mockIdentify).not.toHaveBeenCalled()
  })
})

describe('when an answer never comes', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())
  const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms))

  test('says that it did not work, until a late answer says it did', async () => {
    render(<Unsubscribed from="all" />)
    await wait(14_000)
    expect(heading()).toBeUndefined()
    await wait(1_000)
    expect(heading()).toBe(TRY_AGAIN)

    await answer(0)
    expect(heading()).toBe(ALL)
  })

  test('a late failure does not take back a yes', async () => {
    render(<Unsubscribed from="trazf" />)
    fireEvent.click(button()!)
    await wait(15_000)
    fireEvent.click(button()!)
    await answer(1)
    await fail(0)
    expect(heading()).toBe(ALL)
  })

  test('frees the button too', async () => {
    render(<Unsubscribed from="trazf" />)
    fireEvent.click(button()!)
    await wait(15_000)
    expect(heading()).toBe(TRY_AGAIN)
    expect(button()!.disabled).toBe(false)
  })

  test.each(['visitor', 'account'])('does not wait for the %s', async (who) => {
    mockVisitor = {loadingSubscriber: who === 'visitor'}
    mockViewerLoading = who === 'account'
    render(<Unsubscribed from="all" />)
    await wait(15_000)
    expect(heading()).toBe(NOBODY)
  })
})

test('starts again for another link', async () => {
  const {rerender} = render(<Unsubscribed from="online_presence" />)
  rerender(<Unsubscribed from="portfolio_foundations" />)

  // The answer about the first list says nothing about this one.
  await answer(0)
  expect(heading()).toBeUndefined()
  await answer(1)
  expect(heading()).toMatch(/portfolio_foundations/)

  fireEvent.click(button()!)
  await answer(2)
  expect(heading()).toBe(ALL)
  rerender(<Unsubscribed from="online_presence" />)
  expect(heading()).toBeUndefined()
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
