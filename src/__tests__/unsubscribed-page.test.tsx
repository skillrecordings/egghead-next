/** @jest-environment jsdom */
import * as React from 'react'
import {act, fireEvent, render, screen} from '@testing-library/react'
import Unsubscribed, {getServerSideProps} from '@/pages/unsubscribed'

// "You've been unsubscribed" has to be true. Nobody should have to find out from the next mail.
const mockIdentify = jest.fn()
let mockViewer: {opted_out: boolean; contact_id?: string} | undefined
let mockToken: string | undefined
let mockAddress: string
let mockViewerLoading: boolean
let mockVisitor: {
  subscriber?: {id: string; email?: string}
  linkId?: string | null
  loadingSubscriber: boolean
}

jest.mock('@/hooks/use-cio', () => ({
  __esModule: true,
  default: () => mockVisitor,
  cioIdentify: (...args: unknown[]) => mockIdentify(...args),
}))
jest.mock('@/hooks/use-unsubscribe-link', () => ({
  __esModule: true,
  default: () => ({address: mockAddress, id: mockVisitor.linkId}),
}))
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({
    viewer: mockViewer,
    loading: mockViewerLoading,
    authToken: mockToken,
  }),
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
  mockToken = undefined
  mockAddress = '/unsubscribed'
  mockViewerLoading = false
  mockVisitor = {subscriber: {id: 'someone-id'}, loadingSubscriber: false}
  answers = []
  mockIdentify.mockReset()
  mockIdentify.mockImplementation(
    () => new Promise((save, fail) => answers.push({save, fail})),
  )
})

const heading = () => screen.queryByRole('heading')?.textContent
const button = (name: string | RegExp = /unsubscrib/i) =>
  screen.queryByRole('button', {name}) as HTMLButtonElement | null
const answer = (index: number, value: unknown = SAVED) =>
  act(async () => answers[index].save(value))
const fail = (index: number) =>
  act(async () => answers[index].fail(new Error('502')))

const ALL = "You've been unsubscribed from all emails."
const TRY_AGAIN = "That didn't work. Please try again."
const ASK = 'Do you want to stop all egghead emails?'
const NOBODY = "We couldn't unsubscribe you here."

describe('a link for everything', () => {
  test.each(['all', 'All', 'all-email'])(
    'says so once it is saved: %s',
    async (from) => {
      render(<Unsubscribed from={from} />)
      expect(mockIdentify.mock.calls).toEqual([EVERYTHING])
      expect(heading()).toBeUndefined()

      await answer(0)
      expect(heading()).toBe(ALL)
      // /confirmed can't undo an opt-out from everything.
      expect(screen.queryByRole('link', {name: 'click here'})).toBeNull()
      expect(button()).toBeNull()
    },
  )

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
    render(<Unsubscribed from=" Online_Presence" />)
    expect(mockIdentify.mock.calls).toEqual([
      ['someone-id', {unsubscribed_from_online_presence: true}],
    ])
    expect(heading()).toBeUndefined()

    await answer(0)
    expect(heading()).toBe(
      "You've been unsubscribed from online_presence emails.",
    )
    expect(
      screen.getByRole('link', {name: 'click here'}).getAttribute('href'),
    ).toBe('/confirmed?to=online_presence')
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

  test('can be tried again, or go on to everything', async () => {
    render(<Unsubscribed from="online_presence" />)
    await fail(0)
    expect(heading()).toBe(TRY_AGAIN)
    expect(screen.getByRole('link', {name: 'support@egghead.io'})).toBeTruthy()

    fireEvent.click(button('Try again')!)
    expect(mockIdentify.mock.calls[1]).toEqual(mockIdentify.mock.calls[0])
    expect(heading()).toBe(TRY_AGAIN)
    expect(button('Trying again...')!.disabled).toBe(true)
    await fail(1)

    fireEvent.click(button('Try again')!)
    await answer(2)
    expect(heading()).toMatch(/online_presence/)

    // They left the list, so only everything is left to try again.
    fireEvent.click(button()!)
    await fail(3)
    expect(heading()).toBe(TRY_AGAIN)
    expect(button('Try again')).toBeNull()
    fireEvent.click(button()!)
    await answer(4)
    expect(heading()).toBe(ALL)
  })
})

describe('a link in a newsletter', () => {
  const NO_MORE = "You won't get our newsletters and announcements any more."
  const LEFT = ['someone-id', {unsubscribed_from_genai: true}]
  const owner = (topics: string[]) => ({
    data: {id: 'someone-id', newsletter_topics: topics},
  })

  test('says what it stops once it is saved', async () => {
    render(<Unsubscribed from="genai" />)
    expect(mockIdentify.mock.calls).toEqual([LEFT])
    expect(heading()).toBeUndefined()

    await answer(0)
    expect(heading()).toBe(NO_MORE)
    // Only somebody signed in can switch them back on.
    expect(button('get them again')).toBeNull()
    expect(screen.getByRole('link', {name: 'support@egghead.io'})).toBeTruthy()

    fireEvent.click(button()!)
    await answer(1)
    expect(heading()).toBe(ALL)
    expect(mockIdentify.mock.calls[1]).toEqual(EVERYTHING)
  })

  test('can be tried again', async () => {
    render(<Unsubscribed from="genai" />)
    await fail(0)
    expect(heading()).toBe(TRY_AGAIN)
    fireEvent.click(button('Try again')!)
    await answer(1)

    expect(heading()).toBe(NO_MORE)
    expect(mockIdentify.mock.calls).toEqual([LEFT, LEFT])
  })

  test('puts back what it switched off', async () => {
    render(<Unsubscribed from="genai" />)
    await answer(0, owner(['topic_6']))
    fireEvent.click(button('get them again')!)
    expect(heading()).toBe(NO_MORE)
    expect(button('get them again')!.disabled).toBe(true)
    await answer(1)

    expect(heading()).toBe(
      "You'll get our newsletters and announcements again.",
    )
    expect(mockIdentify.mock.calls[1]).toEqual([
      'someone-id',
      {unsubscribed_from_genai: false, newsletter_topics: ['topic_6']},
    ])
  })

  // Nobody should lose them again by looking at the page once more.
  describe('after getting them again', () => {
    const AGAIN = "You'll get our newsletters and announcements again."
    // After that the page only knows what they did here.
    const ASKED = 'You asked for our newsletters and announcements again.'
    let unmount: () => void
    beforeEach(async () => {
      window.sessionStorage.clear()
      mockAddress = '/unsubscribed?from=genai&link=one'
    })
    const takeBack = async () => {
      unmount = render(<Unsubscribed from="genai" />).unmount
      await answer(0, owner(['topic_6']))
      fireEvent.click(button('get them again')!)
      await answer(1)
      expect(heading()).toBe(AGAIN)
      unmount()
      mockIdentify.mockClear()
      answers = []
    }

    test('a reload changes nothing', async () => {
      await takeBack()
      mockVisitor = {loadingSubscriber: true}
      const {rerender} = render(<Unsubscribed from="genai" />)
      expect(heading()).toBeUndefined()
      mockVisitor = {subscriber: {id: 'someone-id'}, loadingSubscriber: false}
      rerender(<Unsubscribed from="genai" />)
      expect(heading()).toBe(ASKED)
      expect(mockIdentify).not.toHaveBeenCalled()
    })

    test.each([
      ['the email link opened once more', () => (mockAddress += 'x')],
      [
        'somebody else',
        () => (mockVisitor = {...mockVisitor, subscriber: {id: 'next-id'}}),
      ],
    ])('it counts for %s', async (_, change) => {
      await takeBack()
      change()
      render(<Unsubscribed from="genai" />)
      expect(mockIdentify).toHaveBeenCalledTimes(1)
    })

    test.each([
      ['never clicked', () => {}],
      [
        'clicked, and it was not saved',
        async () => {
          fireEvent.click(button('get them again')!)
          await fail(1)
        },
      ],
    ])('says nothing of the kind to somebody who %s', async (_, click) => {
      const first = render(<Unsubscribed from="genai" />)
      await answer(0, owner(['topic_6']))
      await click()
      first.unmount()
      mockIdentify.mockClear()
      answers = []

      render(<Unsubscribed from="genai" />)
      expect(mockIdentify.mock.calls).toEqual([LEFT])
      await answer(0)
      expect(heading()).toBe(NO_MORE)
    })

    // All of these know who the link was for, too.
    describe('with an id in the link', () => {
      const signIn = (id: string, opted_out = false) => {
        mockToken = 'token'
        mockViewer = {opted_out, contact_id: id}
        mockVisitor = {
          subscriber: {id, email: `${id}@example.com`},
          linkId: 'someone-id',
          loadingSubscriber: false,
        }
      }
      beforeEach(async () => {
        signIn('someone-id')
        await takeBack()
      })

      test('a reload changes nothing', () => {
        render(<Unsubscribed from="genai" />)
        expect(heading()).toBe(ASKED)
        expect(mockIdentify).not.toHaveBeenCalled()
      })

      test('promises nothing to somebody who has left everything since', async () => {
        signIn('someone-id', true)
        render(<Unsubscribed from="genai" />)
        expect(heading()).not.toBe(ASKED)
        await answer(0)
        expect(heading()).toBe(NO_MORE)
      })

      test('is not for the next one signed in', async () => {
        signIn('next-id')
        render(<Unsubscribed from="genai" />)
        expect(heading()).not.toBe(ASKED)
        expect(mockIdentify.mock.calls[0]).toEqual([
          'next-id',
          {unsubscribed_from_genai: true},
        ])
        await answer(0, {data: {id: 'next-id'}})
        await answer(1)
        expect(heading()).toBe(NO_MORE)
      })

      test.each([
        ['who it is', {id: 'someone-id'}],
        ['if they left', {id: 'someone-id', email: 'someone@example.com'}],
      ])('waits for the account to say %s', async (_, subscriber) => {
        jest.useFakeTimers()
        try {
          mockViewer = undefined
          mockViewerLoading = true
          mockVisitor = {...mockVisitor, subscriber}
          const {rerender} = render(<Unsubscribed from="genai" />)
          expect(heading()).toBeUndefined()
          // Also when it takes very long.
          act(() => void jest.advanceTimersByTime(20_000))
          expect(heading()).toBeUndefined()
          expect(mockIdentify).not.toHaveBeenCalled()

          // It's asked for twice, and once is enough.
          signIn('someone-id')
          rerender(<Unsubscribed from="genai" />)
          expect(heading()).toBe(ASKED)
          expect(mockIdentify).not.toHaveBeenCalled()
        } finally {
          jest.useRealTimers()
        }
      })
    })

    // It's the same address when the link is opened once more.
    test('it counts for an address without `link`', async () => {
      mockAddress = '/unsubscribed?from=genai'
      await takeBack()
      render(<Unsubscribed from="genai" />)
      expect(mockIdentify.mock.calls).toEqual([LEFT])
    })

    test('works without a place to keep it', async () => {
      const deny = () => {
        throw new Error('denied')
      }
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation(deny)
      jest.spyOn(Storage.prototype, 'getItem').mockImplementation(deny)
      await takeBack()
      render(<Unsubscribed from="genai" />)
      expect(mockIdentify.mock.calls).toEqual([LEFT])
      jest.restoreAllMocks()
    })
  })

  test('says so when it could not put them back', async () => {
    render(<Unsubscribed from="genai" />)
    await answer(0, owner(['topic_5', 'topic_6']))
    fireEvent.click(button('get them again')!)
    await fail(1)

    // It can have worked, with only the answer lost.
    expect(heading()).toBe(
      "We couldn't confirm that your newsletters are back on.",
    )
    expect(button('get them again')).toBeNull()
    expect(screen.getByRole('link', {name: 'support@egghead.io'})).toBeTruthy()
  })

  test('has nothing to put back when they were off before', async () => {
    render(<Unsubscribed from="genai" />)
    await answer(0, owner([]))
    expect(heading()).toBe(NO_MORE)
    expect(button('get them again')).toBeNull()
  })
})

test('an answer about one person says nothing about the next', async () => {
  const {rerender} = render(<Unsubscribed from="trazf" />)
  fireEvent.click(button()!)
  await answer(0)
  expect(heading()).toBe(ALL)

  mockVisitor = {subscriber: {id: 'next-id'}, loadingSubscriber: false}
  rerender(<Unsubscribed from="trazf" />)
  expect(heading()).toBe(ASK)
})

test.each([
  ['course_completions', 'course_completions'],
  ['unsubscribe_onboarding', 'onboarding'],
])('for another list it offers to leave everything: %s', async (from, name) => {
  render(<Unsubscribed from={from} />)
  expect(mockIdentify.mock.calls).toEqual([
    ['someone-id', {[`unsubscribed_from_${name}`]: true}],
  ])
  await (name === 'onboarding' ? fail(0) : answer(0))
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

// Somebody signed in can open a link from a mail to another of their addresses.
describe('a link for another person than the one signed in', () => {
  const LEFT = {unsubscribed_from_genai: true}
  const linkSaved = {data: {id: 'link-id'}}
  const signedIn = {id: 'someone-id', email: 'someone@example.com'}
  beforeEach(() => {
    mockToken = 'token'
    mockViewer = {opted_out: false, contact_id: 'someone-id'}
    mockVisitor = {
      subscriber: signedIn,
      linkId: 'link-id',
      loadingSubscriber: false,
    }
  })

  test('says so only once it is saved for both', async () => {
    render(<Unsubscribed from="all" />)
    // The one signed in comes first.
    expect(mockIdentify.mock.calls).toEqual([EVERYTHING])
    await answer(0)
    expect(heading()).toBeUndefined()
    await answer(1, linkSaved)

    expect(heading()).toBe(ALL)
    expect(mockIdentify.mock.calls).toEqual([
      EVERYTHING,
      ['link-id', {unsubscribed: true}],
    ])
  })

  test.each([
    {failed: 0, left: 'someone-id'},
    {failed: 1, left: 'link-id'},
  ])('tries again only for $left', async ({failed, left}) => {
    render(<Unsubscribed from="genai" />)
    await (failed === 0 ? fail(0) : answer(0))
    await (failed === 1 ? fail(1) : answer(1, linkSaved))
    expect(heading()).toBe(TRY_AGAIN)

    fireEvent.click(button('Try again')!)
    expect(mockIdentify.mock.calls.slice(2)).toEqual([[left, LEFT]])
    await answer(2, {data: {id: left}})
    expect(heading()).toMatch(/You won't get our newsletters/)
  })

  test('puts back only what the one signed in had', async () => {
    render(<Unsubscribed from="genai" />)
    await answer(0, {data: {id: 'someone-id', newsletter_topics: ['topic_5']}})
    await answer(1, linkSaved)
    fireEvent.click(button('get them again')!)
    await answer(2)

    expect(heading()).toMatch(/You'll get our newsletters/)
    expect(mockIdentify.mock.calls.slice(2)).toEqual([
      [
        'someone-id',
        {unsubscribed_from_genai: false, newsletter_topics: ['topic_5']},
      ],
    ])
  })

  test('still has a way back when the other one needed a second try', async () => {
    render(<Unsubscribed from="genai" />)
    await answer(0, {data: {id: 'someone-id', newsletter_topics: ['topic_5']}})
    await fail(1)
    fireEvent.click(button('Try again')!)
    await answer(2, linkSaved)
    expect(button('get them again')).toBeTruthy()
  })

  test('does so for the button too', async () => {
    render(<Unsubscribed from="trazf" />)
    fireEvent.click(button()!)
    await answer(0)
    await answer(1, linkSaved)
    expect(heading()).toBe(ALL)
    expect(mockIdentify.mock.calls.map(([id]) => id)).toEqual([
      'someone-id',
      'link-id',
    ])
  })

  test('works for the link when the one signed in has opted out before', async () => {
    mockViewer = {opted_out: true}
    mockVisitor = {linkId: 'link-id', loadingSubscriber: false}
    render(<Unsubscribed from="all" />)
    await answer(0, linkSaved)

    expect(heading()).toBe(ALL)
    expect(mockIdentify.mock.calls).toEqual([['link-id', {unsubscribed: true}]])
  })

  test('asks once when both are the same', async () => {
    mockVisitor = {...mockVisitor, linkId: 'someone-id'}
    render(<Unsubscribed from="genai" />)
    await fail(0)
    expect(heading()).toBe(TRY_AGAIN)
    expect(mockIdentify).toHaveBeenCalledTimes(1)
    fireEvent.click(button('Try again')!)
    await answer(1)
    expect(heading()).toMatch(/You won't get our newsletters/)
    expect(mockIdentify).toHaveBeenCalledTimes(2)
  })

  test('waits until it knows who is signed in', async () => {
    mockVisitor = {linkId: 'link-id', loadingSubscriber: true}
    const {rerender} = render(<Unsubscribed from="all" />)
    expect(mockIdentify).not.toHaveBeenCalled()
    expect(heading()).toBeUndefined()

    mockVisitor = {
      subscriber: signedIn,
      linkId: 'link-id',
      loadingSubscriber: false,
    }
    rerender(<Unsubscribed from="all" />)
    await answer(0)
    await answer(1, linkSaved)
    expect(heading()).toBe(ALL)
  })

  // Then /api/cio-subscriber answers with nothing, or with the id in the
  // cookie. That's the one in the link.
  describe.each([undefined, {id: 'link-id'}])(
    'when the lookup of the one signed in failed: %j',
    (subscriber) => {
      beforeEach(() => (mockVisitor = {...mockVisitor, subscriber}))

      test('takes the id from their account', async () => {
        render(<Unsubscribed from="all" />)
        await answer(0)
        expect(heading()).toBeUndefined()
        await answer(1, linkSaved)

        expect(heading()).toBe(ALL)
        expect(mockIdentify.mock.calls.map(([id]) => id)).toEqual([
          'someone-id',
          'link-id',
        ])
      })

      test.each([
        ['their account has no id', {opted_out: false}],
        ['we could not load their account', undefined],
      ])('never says it worked when %s', async (_, viewer) => {
        mockViewer = viewer
        const {rerender} = render(<Unsubscribed from="all" />)
        // The address in the link has still asked us to stop.
        await answer(0, linkSaved)
        expect(heading()).toBe(NOBODY)
        expect(mockIdentify.mock.calls).toEqual([
          ['link-id', {unsubscribed: true}],
        ])

        mockVisitor = {...mockVisitor, subscriber: signedIn}
        rerender(<Unsubscribed from="all" />)
        await answer(1)
        expect(heading()).toBe(ALL)
        expect(mockIdentify.mock.calls.slice(1)).toEqual([EVERYTHING])
      })

      test.each(['trazf', 'onboarding'])(
        'still has the button when we could not load their account: %s',
        async (from) => {
          mockViewer = undefined
          render(<Unsubscribed from={from} />)
          // Leaving a list we know comes before the question.
          const before = mockIdentify.mock.calls.length
          if (before > 0) await answer(0, linkSaved)
          expect(heading()).toBe(ASK)
          fireEvent.click(button()!)
          expect(mockIdentify.mock.calls.slice(before)).toEqual([
            ['link-id', {unsubscribed: true}],
          ])
          await answer(before, linkSaved)
          // Their own address may still get our mails.
          expect(heading()).toBe(NOBODY)
          expect(button()).toBeNull()
        },
      )

      test('does not use an id that cannot be one', async () => {
        mockViewer = {opted_out: false, contact_id: 'two ids'}
        render(<Unsubscribed from="all" />)
        await answer(0, linkSaved)
        expect(heading()).toBe(NOBODY)
        expect(mockIdentify.mock.calls.map(([id]) => id)).toEqual(['link-id'])
      })

      test('waits for their account', () => {
        mockViewer = undefined
        mockViewerLoading = true
        render(<Unsubscribed from="all" />)
        expect(heading()).toBeUndefined()
        expect(mockIdentify).not.toHaveBeenCalled()
      })
    },
  )
})

// Another mail link in another tab changes the cookie, and that's about somebody else.
test('signed out, only the one in the link counts', async () => {
  mockVisitor = {...mockVisitor, linkId: 'link-id'}
  render(<Unsubscribed from="all" />)
  await answer(0, {data: {id: 'link-id'}})
  expect(heading()).toBe(ALL)
  expect(mockIdentify.mock.calls).toEqual([['link-id', {unsubscribed: true}]])
})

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

  test('saves the one in the link also when the other hangs', async () => {
    mockViewer = {opted_out: false, contact_id: 'someone-id'}
    mockVisitor = {linkId: 'link-id', loadingSubscriber: false}
    render(<Unsubscribed from="genai" />)
    await wait(5000)
    expect(mockIdentify.mock.calls.map(([id]) => id)).toEqual([
      'someone-id',
      'link-id',
    ])
    await answer(1, {data: {id: 'link-id'}})
    expect(heading()).toBeUndefined()
    await wait(10_000)
    expect(heading()).toBe(TRY_AGAIN)

    fireEvent.click(button('Try again')!)
    await answer(2)
    expect(heading()).toMatch(/You won't get our newsletters/)
    expect(mockIdentify).toHaveBeenCalledTimes(3)
  })

  test('does not say it failed when the account comes late', async () => {
    mockVisitor = {linkId: 'link-id', loadingSubscriber: true}
    const {rerender} = render(<Unsubscribed from="genai" />)
    await wait(15_000)
    await answer(0, {data: {id: 'link-id'}})
    expect(heading()).toMatch(/You won't get our newsletters/)

    mockViewer = {opted_out: false, contact_id: 'someone-id'}
    rerender(<Unsubscribed from="genai" />)
    expect(heading()).toBeUndefined()
    await answer(1)
    expect(heading()).toMatch(/You won't get our newsletters/)
  })

  test('goes on with the link when it takes long to see who is signed in', async () => {
    mockVisitor = {linkId: 'link-id', loadingSubscriber: true}
    render(<Unsubscribed from="all" />)
    await wait(15_000)
    expect(mockIdentify.mock.calls).toEqual([['link-id', {unsubscribed: true}]])
    await answer(0, {data: {id: 'link-id'}})
    expect(heading()).toBe(ALL)
  })

  test.each(['visitor', 'account'])('does not wait for the %s', async (who) => {
    mockVisitor = {loadingSubscriber: who === 'visitor'}
    mockViewerLoading = who === 'account'
    render(<Unsubscribed from="all" />)
    await wait(15_000)
    expect(heading()).toBe(NOBODY)
  })
})

const MAYBE_DONE =
  "If you've already opened this link and it said that you're unsubscribed, there's nothing more to do."

test('does not talk about a link when there was none', () => {
  mockVisitor = {loadingSubscriber: false}
  render(<Unsubscribed from="all" />)
  expect(heading()).toBe("We couldn't unsubscribe you here.")
  expect(document.body.textContent).not.toContain(MAYBE_DONE)
})

// The mail can have gone to anybody then.
describe('a link with an id that cannot be anybody', () => {
  const signIn = () => {
    mockToken = 'token'
    mockViewer = {opted_out: false, contact_id: 'someone-id'}
  }
  beforeEach(() => {
    mockVisitor = {...mockVisitor, linkId: null}
  })

  test.each(['all', 'genai', 'course_completions', 'trazf'])(
    'does nothing for the one in the cookie: %s',
    (from) => {
      render(<Unsubscribed from={from} />)
      expect(heading()).toBe("We couldn't unsubscribe you here.")
      expect(button()).toBeNull()
      expect(screen.getByRole('link', {name: 'sign in'})).toBeTruthy()
      expect(document.body.textContent).toContain(MAYBE_DONE)
      expect(mockIdentify).not.toHaveBeenCalled()
    },
  )

  test.each(['all', 'genai', 'course_completions', 'trazf'])(
    'leaves the one signed in their button: %s',
    async (from) => {
      signIn()
      render(<Unsubscribed from={from} />)
      expect(heading()).toBe("We couldn't unsubscribe you here.")
      expect(document.body.textContent).toContain(
        "This link doesn't tell us which address it was sent to.",
      )
      expect(document.body.textContent).toContain(MAYBE_DONE)
      expect(mockIdentify).not.toHaveBeenCalled()

      fireEvent.click(button()!)
      expect(button()!.disabled).toBe(true)
      expect(mockIdentify.mock.calls).toEqual([EVERYTHING])
      await answer(0)
      expect(heading()).toBe(ALL)
      expect(document.body.textContent).toContain(
        "That's for the account you're signed in with.",
      )
      expect(document.body.textContent).not.toContain(MAYBE_DONE)
    },
  )

  test('can be tried again', async () => {
    signIn()
    render(<Unsubscribed from="genai" />)
    fireEvent.click(button()!)
    await fail(0)
    expect(heading()).toBe(TRY_AGAIN)
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(button()!)
    expect(heading()).toBe(TRY_AGAIN)
    await answer(1)
    expect(heading()).toBe(ALL)
    expect(mockIdentify.mock.calls).toEqual([EVERYTHING, EVERYTHING])
  })

  test('says that they already are', () => {
    signIn()
    mockViewer = {opted_out: true}
    render(<Unsubscribed from="genai" />)
    expect(heading()).toBe("You're already unsubscribed from all emails.")
    expect(button()).toBeNull()
  })

  test('waits until it knows who is signed in', () => {
    mockVisitor = {linkId: null, loadingSubscriber: true}
    render(<Unsubscribed from="all" />)
    expect(heading()).toBeUndefined()
    expect(mockIdentify).not.toHaveBeenCalled()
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
