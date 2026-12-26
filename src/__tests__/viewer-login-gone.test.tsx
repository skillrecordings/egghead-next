/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://www.egghead.io/privacy"}
 */
import * as React from 'react'
import {act, render} from '@testing-library/react'
import {ViewerProvider, useViewer} from '@/context/viewer-context'
import {
  ACCESS_TOKEN_KEY,
  EXPIRES_AT_KEY,
  USER_KEY,
  VIEWING_AS_USER_KEY,
} from '@/utils/auth'
import {CIO_IDENTIFIER_KEY} from '@/config'
import cookie from '@/utils/cookies'

jest.mock('axios', () => {
  const mockHttp = {get: jest.fn(), post: jest.fn()}
  return {
    __esModule: true,
    default: {create: () => mockHttp},
    mockHttp,
  }
})
jest.mock('@/utils/analytics', () => ({
  __esModule: true,
  default: {identify: jest.fn()},
}))
jest.mock('@/hooks/use-token-signer', () => ({
  __esModule: true,
  default: jest.fn(),
}))
jest.mock('@/hooks/use-affiliate-assigner', () => ({
  __esModule: true,
  default: jest.fn(),
}))
jest.mock('@/server/ability', () => ({
  canDoNothingAbility: {},
  getAbilityFromToken: jest.fn().mockResolvedValue({}),
}))

const {mockHttp} = jest.requireMock('axios') as {
  mockHttp: {get: jest.Mock}
}

const member = {id: 7, email: 'member@example.com', contact_id: 'co_member'}
const other = {id: 8, email: 'other@example.com', contact_id: 'co_other'}

const signIn = (token: string) => {
  cookie.set(ACCESS_TOKEN_KEY, token)
  localStorage.setItem(ACCESS_TOKEN_KEY, token)
  localStorage.setItem(EXPIRES_AT_KEY, String(Date.now() + 60_000))
}
const signOutInAnotherTab = () => {
  for (const name of [ACCESS_TOKEN_KEY, 'eh_user', CIO_IDENTIFIER_KEY]) {
    cookie.remove(name)
  }
  localStorage.clear()
}

let seen: any
const Page = () => {
  seen = useViewer()
  return null
}
// A new element each time, as when somebody clicks on to another page.
const page = (extra?: React.ReactElement) => (
  <ViewerProvider>
    <Page />
    {extra}
  </ViewerProvider>
)
const openPage = async () => {
  let rerender: (ui: React.ReactElement) => void = () => {}
  await act(async () => {
    rerender = render(page()).rerender
  })
  return (extra?: React.ReactElement) => act(async () => rerender(page(extra)))
}

beforeEach(() => {
  jest.clearAllMocks()
  signOutInAnotherTab()
  mockHttp.get.mockImplementation(async (_url, {headers}) => ({
    status: 200,
    data: /member/.test(headers.Authorization) ? member : other,
  }))
})

test('the page forgets who signed out in another tab', async () => {
  signIn('members')
  const clickOn = await openPage()
  expect(seen.viewer).toEqual(member)

  signOutInAnotherTab()
  mockHttp.get.mockClear()
  await clickOn()

  expect(seen).toMatchObject({
    viewer: null,
    authenticated: false,
    loading: false,
    authToken: undefined,
  })
  expect(mockHttp.get).not.toHaveBeenCalled()
})

test.each([
  ['a login', false],
  ['viewing as somebody', true],
])('the page forgets them when %s runs out', async (_, viewingAs) => {
  signIn('members')
  if (viewingAs) localStorage.setItem(VIEWING_AS_USER_KEY, member.email)
  const clickOn = await openPage()
  expect(seen.viewer).toEqual(member)

  localStorage.setItem(EXPIRES_AT_KEY, '1000')
  await clickOn()

  expect(seen).toMatchObject({
    viewer: null,
    authenticated: false,
    loading: false,
  })
  expect(cookie.get(ACCESS_TOKEN_KEY)).toBeUndefined()
  expect(localStorage.length).toBe(0)
})

test.each([
  ['signed out in another tab', signOutInAnotherTab],
  ['ran out', () => localStorage.setItem(EXPIRES_AT_KEY, '1000')],
])('nobody is signed in when a login %s while it loads', async (_, end) => {
  signIn('members')
  let answer: (value: unknown) => void = () => {}
  mockHttp.get.mockReturnValue(new Promise((done) => (answer = done)))
  const clickOn = await openPage()
  expect(seen.loading).toBe(true)

  end()
  await act(async () => answer({status: 200, data: member}))
  await clickOn()

  expect(seen).toMatchObject({
    viewer: null,
    authenticated: false,
    loading: false,
  })
  expect(localStorage.getItem(USER_KEY)).toBeNull()
})

test('a login that has just started in another tab stays', async () => {
  signIn('members')
  const clickOn = await openPage()
  signOutInAnotherTab()

  // After this page has looked for a login, and before it forgets the last one.
  const OtherTab = () => {
    React.useLayoutEffect(() => {
      signIn('others')
      cookie.set(CIO_IDENTIFIER_KEY, other.contact_id)
      localStorage.setItem(USER_KEY, JSON.stringify(other))
    }, [])
    return null
  }
  await clickOn(<OtherTab />)

  expect(cookie.get(ACCESS_TOKEN_KEY)).toBe('others')
  expect(cookie.get(CIO_IDENTIFIER_KEY)).toBe(other.contact_id)
  expect(JSON.parse(localStorage.getItem(USER_KEY)!)).toEqual(other)

  await clickOn()
  expect(seen).toMatchObject({viewer: other, authenticated: true})
})
