/** @jest-environment jsdom */
import * as React from 'react'
import {act, cleanup, render, screen} from '@testing-library/react'
import useCio, {CioProvider} from '@/hooks/use-cio'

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
  await act(async () => {
    render(
      <CioProvider>
        <Ids />
      </CioProvider>,
    )
  })
  return screen.getByText(/ /).textContent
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
  beforeEach(() => open('?from=genai&cio_id=link-id'))

  test('of the same page still knows it', async () => {
    expect(await open('?from=genai')).toBe('someone-id link-id')
    expect(await open('?from=genai')).toBe('someone-id link-id')
  })

  test('takes a newer link', async () => {
    expect(await open('?from=genai&cio_id=newer')).toBe('someone-id newer')
    expect(await open('?from=genai')).toBe('someone-id newer')
  })

  test('knows the id of each link, going back from another one too', async () => {
    expect(await open('?from=all&cio_id=other')).toBe('someone-id other')
    expect(await open('?from=genai')).toBe('someone-id link-id')
    expect(await open('?from=all')).toBe('someone-id other')
  })

  test.each([
    ['?from=all', '/unsubscribed'],
    ['', '/unsubscribed'],
    ['?from=genai', '/confirmed'],
  ])('does not know it at another address: %s of %s', async (search, path) => {
    expect(await open(search, path)).toBe('someone-id undefined')
  })

  test('works without a place to keep it', async () => {
    const get = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('denied')
      })
    expect(await open('?from=genai')).toBe('someone-id undefined')
    get.mockRestore()
  })
})

test('passes the id on only to the unsubscribe page', async () => {
  expect(await open('?cio_id=link-id', '/pricing')).toBe('someone-id undefined')
  expect(mockSaveId).toHaveBeenCalledWith('link-id')
  expect(window.sessionStorage).toHaveLength(0)
})
