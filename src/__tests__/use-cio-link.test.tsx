/** @jest-environment jsdom */
import * as React from 'react'
import {act, cleanup, render, screen} from '@testing-library/react'
import useCio, {CioProvider} from '@/hooks/use-cio'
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
jest.mock('@/utils/cio/save-cio-id-cookie', () => ({
  saveCioIdFromLink: (...args: unknown[]) => mockSaveId(...args),
}))

const Ids = () => {
  const {subscriber, linkId} = useCio()
  return <p>{`${subscriber?.id} ${linkId}`}</p>
}

const open = async (search: string, path = '/unsubscribed') => {
  cleanup()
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

test.each(['', '?from=genai', '?cio_id=', '?cio_id=..', '?cio_id=a/b'])(
  'has none when the link has none we can use: %p',
  async (search) => {
    expect(await open(search)).toBe('someone-id undefined')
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
    for (const search of ['?from=genai', '', page.replace('genai', 'all')])
      expect(await open(search)).toBe('someone-id undefined')
    expect(await open(page, '/confirmed')).toBe('someone-id undefined')
  })

  test('works without a place to keep it', async () => {
    const get = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('denied')
      })
    expect(await open(page)).toBe('someone-id undefined')
    get.mockRestore()
  })
})

test('passes the id on only to the unsubscribe page', async () => {
  expect(await open('?cio_id=link-id', '/pricing')).toBe('someone-id undefined')
  expect(await openLink('?a=1&cio_id=link-id', '/pricing')).toBe('?a=1')
  expect(mockSaveId).toHaveBeenCalledWith('link-id')
  expect(window.sessionStorage).toHaveLength(0)
})
