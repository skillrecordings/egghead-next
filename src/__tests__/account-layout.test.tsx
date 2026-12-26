import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {cookies} from 'next/headers'
import {redirect} from 'next/navigation'
import UserPageLayout from '@/app/user/layout'
import fetchEggheadUser from '@/api/egghead/users/from-token'

jest.mock('@/styles/index.css', () => ({}))
jest.mock('next/headers', () => ({cookies: jest.fn()}))
jest.mock('next/navigation', () => ({
  redirect: jest.fn(() => {
    throw new Error('redirect')
  }),
  usePathname: () => '/user/membership',
}))
jest.mock('@/api/egghead/users/from-token', () => jest.fn())
jest.mock('@/utils/auth', () => ({ACCESS_TOKEN_KEY: 'test-cookie'}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@/app/providers', () => ({
  Providers: ({children}: React.PropsWithChildren) => children,
}))
jest.mock('@/components/app/header/server-header-shell', () => () => null)
jest.mock('@/components/app/app-footer', () => () => null)
jest.mock(
  '@/components/app/app-main',
  () =>
    ({children}: React.PropsWithChildren) =>
      children,
)
jest.mock(
  '@/components/login-required',
  () =>
    ({children}: React.PropsWithChildren) =>
      children,
)
let mockAuthenticated = false
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({loading: false, authenticated: mockAuthenticated}),
}))

const layout = () => UserPageLayout({children: <p>Member details</p>})
const lookup = jest.mocked(fetchEggheadUser)
beforeEach(() => {
  jest.clearAllMocks()
  mockAuthenticated = false
  ;(cookies as jest.Mock).mockResolvedValue({get: () => ({value: 'fixture'})})
})

async function expectLogin() {
  await expect(layout()).rejects.toThrow('redirect')
  expect(redirect).toHaveBeenCalledWith('/login')
}

test('a refused login redirects before the client viewer gate can hide the page', async () => {
  lookup.mockRejectedValueOnce({
    isAxiosError: true,
    response: {status: 403, headers: {'x-request-id': 'fixture'}, data: ''},
  })
  await expectLogin()
})

test('no login redirects without asking Rails', async () => {
  ;(cookies as jest.Mock).mockResolvedValue({get: () => undefined})
  await expectLogin()
  expect(lookup).not.toHaveBeenCalled()
})

test('a guest discount response redirects to login', async () => {
  ;(lookup as jest.Mock).mockResolvedValueOnce({discount_duration: 2})
  await expectLogin()
})

test('an outage leaves the retry button in place', async () => {
  lookup.mockRejectedValueOnce({isAxiosError: true, response: {status: 503}})
  const html = renderToStaticMarkup(await layout())
  expect(redirect).not.toHaveBeenCalled()
  expect(html).toContain('Try again')
  expect(html).not.toContain('Member details')
})

test.each([
  ['active', true],
  ['trialing', true],
  ['past_due', true],
  ['canceled', false],
  ['unpaid', false],
])(
  'the owner of a team whose plan is %s has a Team entry: %s',
  async (status, shown) => {
    mockAuthenticated = true
    ;(lookup as jest.Mock).mockResolvedValueOnce({
      id: 42,
      email: 'owner@example.invalid',
      memberships: [{status, owner: {email: 'owner@example.invalid'}}],
    })
    const html = renderToStaticMarkup(await layout())
    expect(html.includes('href="/user/team"')).toBe(shown)
  },
)

test('a member sees the requested page', async () => {
  mockAuthenticated = true
  ;(lookup as jest.Mock).mockResolvedValueOnce({id: 42})
  expect(renderToStaticMarkup(await layout())).toContain('Member details')
  expect(redirect).not.toHaveBeenCalled()
})
