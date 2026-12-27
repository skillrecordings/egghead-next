/** @jest-environment jsdom */
import * as React from 'react'
import {act, cleanup, render, screen} from '@testing-library/react'
import useCio, {CioProvider} from '@/hooks/use-cio'
import useUnsubscribeLink from '@/hooks/use-unsubscribe-link'
import {ONE_TIME_ADDRESS_SCRIPT} from '@/utils/one-time-address'

const mockGet = jest.fn()
const mockSaveId = jest.fn()

jest.mock('axios', () => {
  const axios = {
    create: () => ({}),
    get: (...args: unknown[]) => mockGet(...args),
    post: async () => ({}),
  }
  return {__esModule: true, default: axios, ...axios}
})
const mockAddress = () => window.location.pathname + window.location.search
jest.mock('next/router', () => ({useRouter: () => ({asPath: mockAddress()})}))
jest.mock('@/utils/cio/save-cio-id-cookie', () => ({
  saveCioIdFromLink: (...args: unknown[]) => mockSaveId(...args),
}))

const Ids = () => {
  const {subscriber} = useCio()
  const link = useUnsubscribeLink()
  return <p>{`${subscriber?.id} ${link?.id}`}</p>
}

const open = async (search: string, path = '/unsubscribed') => {
  cleanup()
  // Another page load knows only what the tab keeps.
  delete window.__unsubscribeLink
  window.history.replaceState(null, '', `${path}${search}`)
  // As the browser does, before anything else on the page.
  window.eval(ONE_TIME_ADDRESS_SCRIPT)
  expect(window.location.search).not.toContain('cio_id')
  await act(async () => {
    render(
      <CioProvider>
        <Ids />
      </CioProvider>,
    )
  })
  return screen.getByText(/ /).textContent
}

/** Opens a link, and returns what the address is after that. */
const openLink = async (search: string, path?: string) => {
  await open(search, path)
  return window.location.search
}

beforeEach(() => {
  window.sessionStorage.clear()
  mockSaveId.mockReset()
  mockGet.mockResolvedValue({data: {id: 'someone-id'}})
})

test('knows the id in the link next to the one signed in', async () => {
  expect(await open('?from=genai&cio_id=link-id')).toBe('someone-id link-id')
  expect(mockSaveId).toHaveBeenCalledWith('link-id')
})

test.each(['', '?from=genai'])('has none without one: %p', async (search) => {
  expect(await open(search)).toBe('someone-id undefined')
})

// The page must not take somebody else then.
test.each(['', '..', 'a/b', 'a+b', 'cio_0a1b0c2d', 'undefined', 'null'])(
  'knows that the link had one we cannot use: %p',
  async (id) => {
    const page = await openLink(`?from=genai&cio_id=${id}`)
    expect(await open(page)).toBe('someone-id null')
    expect(await open(page)).toBe('someone-id null')
    expect(await open(`?cio_id=${id}`, '/pricing')).toBe('someone-id undefined')
    expect(mockSaveId).not.toHaveBeenCalled()
  },
)

test('takes the first of two', async () => {
  expect(await open('?cio_id=link-id&cio_id=other')).toBe('someone-id link-id')
})

// The id leaves the address at once, so that nobody else gets to see it.
describe('a reload', () => {
  let page: string
  beforeEach(async () => {
    page = await openLink('?from=genai&cio_id=link-id')
  })

  test('of the same page still knows it', async () => {
    expect(page).toMatch(/^\?from=genai&link=[a-z0-9]+$/)
    expect(await open(page)).toBe('someone-id link-id')
    expect(await openLink(page)).toBe(page)
    expect(await open(page)).toBe('someone-id link-id')
  })

  // Two people's links can be the same but for the id.
  test.each(['?from=genai&cio_id=other', '?from=all&cio_id=other'])(
    'knows the id of each link, going back from another one too: %s',
    async (link) => {
      const next = await openLink(link)
      expect(await open(next)).toBe('someone-id other')
      expect(await open(page)).toBe('someone-id link-id')
      expect(await open(next)).toBe('someone-id other')
    },
  )

  test('does not know it at another address', async () => {
    for (const search of ['?from=genai', ''])
      expect(await open(search)).toBe('someone-id undefined')
    // But that one had an id too.
    expect(await open(page.replace('genai', 'all'))).toBe('someone-id null')
  })

  test('works without a place to keep it', async () => {
    const get = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('denied')
      })
    expect(await open(page)).toBe('someone-id null')
    // Until then the page itself knows it.
    expect(await open('?cio_id=link-id')).toBe('someone-id link-id')
    get.mockRestore()
  })
})

// A slow phone, or a script of ours that didn't load.
describe('a reload before our own code has started', () => {
  const start = (address: string) => {
    window.history.replaceState(null, '', address)
    window.eval(ONE_TIME_ADDRESS_SCRIPT)
    // What the page itself knew is gone.
    delete window.__mailLinkId
    return window.location.search
  }

  test('still knows the id of an unsubscribe link', async () => {
    const page = start('/unsubscribed?from=genai&cio_id=link-id')
    expect(await open(page)).toBe('someone-id link-id')
    expect(mockSaveId).toHaveBeenCalledWith('link-id')
    expect(await open(page)).toBe('someone-id link-id')
  })

  test('knows the one of each link', async () => {
    const one = start('/unsubscribed?from=genai&cio_id=link-id')
    const two = start('/unsubscribed?from=genai&cio_id=other')
    expect(await open(one)).toBe('someone-id link-id')
    expect(await open(two)).toBe('someone-id other')
  })

  test('saves the id of any other link, once', async () => {
    start('/pricing?a=1&cio_id=link-id')
    await open('?a=2', '/pricing')
    expect(mockSaveId).not.toHaveBeenCalled()
    await open('?a=1', '/pricing')
    expect(mockSaveId.mock.calls).toEqual([['link-id']])
    await open('?a=1', '/pricing')
    expect(mockSaveId).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage).toHaveLength(0)
  })
})

test('works the same on /confirmed', async () => {
  const path = '/confirmed'
  const theirs = await openLink('?to=onboarding&cio_id=link-id', path)
  expect(theirs).toMatch(/^\?to=onboarding&link=[a-z0-9]+$/)
  expect(await open(theirs, path)).toBe('someone-id link-id')
  const nobodys = await openLink('?to=onboarding&cio_id=', path)
  expect(await open(nobodys, path)).toBe('someone-id null')
  expect(await open(theirs, path)).toBe('someone-id link-id')
  // As from our own unsubscribe page.
  expect(await open('?to=onboarding', path)).toBe('someone-id undefined')
})

test('passes the id on only to the pages it matters to', async () => {
  expect(await open('?cio_id=link-id', '/pricing')).toBe('someone-id undefined')
  expect(await openLink('?a=1&cio_id=link-id', '/pricing')).toBe('?a=1')
  expect(mockSaveId).toHaveBeenCalledWith('link-id')
  expect(window.sessionStorage).toHaveLength(0)
})
