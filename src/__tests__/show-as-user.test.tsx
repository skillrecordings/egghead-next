/** @jest-environment jsdom */
import * as React from 'react'
import {act, render, screen, waitFor} from '@testing-library/react'
import {ViewerProvider, useViewer} from '@/context/viewer-context'
import Redirect from '@/pages/redirect'
import {ONE_TIME_ADDRESS_SCRIPT, signInReturn} from '@/utils/one-time-address'

const mockAuth = {
  becomeUser: jest.fn(),
  handleAuthentication: jest.fn(),
  refreshUser: jest.fn(),
  getAuthToken: jest.fn(),
}
jest.mock('@/utils/auth', () => ({
  __esModule: true,
  ACCESS_TOKEN_KEY: 'token',
  default: jest.fn(() => ({
    becomeUser: (...args: any[]) => mockAuth.becomeUser(...args),
    handleAuthentication: () => mockAuth.handleAuthentication(),
    refreshUser: (...args: any[]) => mockAuth.refreshUser(...args),
    getAuthToken: () => mockAuth.getAuthToken(),
    getLocalUser: () => null,
    isAuthenticated: () => true,
    monitor: () => undefined,
    clearLocalStorage: () => Promise.resolve(),
  })),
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

const member = {id: 7, email: 'a+b@example.com'}
const staff = {id: 1, email: 'staff@example.com'}

function open(address: string) {
  delete window.__oneTimeAddress
  window.history.replaceState(null, '', address)
  window.eval(ONE_TIME_ADDRESS_SCRIPT)
}

beforeEach(() => {
  jest.resetAllMocks()
})

test('the sign-in page signs staff in as the member they asked for', async () => {
  // Never answers, so the page stays put.
  mockAuth.becomeUser.mockReturnValue(new Promise(() => {}))
  open('/redirect?show-as-user=a+b@example.com#access_token=staffs-own')
  render(
    <React.StrictMode>
      <Redirect />
    </React.StrictMode>,
  )
  expect(mockAuth.becomeUser.mock.calls).toEqual([
    ['a+b@example.com', 'staffs-own'],
  ])
  expect(mockAuth.handleAuthentication).not.toHaveBeenCalled()
  expect(signInReturn()).toBe('')
})

test('the sign-in page says so when that fails', async () => {
  mockAuth.becomeUser.mockResolvedValue(undefined)
  open('/redirect?show-as-user=a@example.com#access_token=staffs-own')
  render(<Redirect />)
  expect(await screen.findByRole('alert')).toBeTruthy()
})

test("the staff member's own session doesn't win on any other page", async () => {
  let become: (user: unknown) => void = () => {}
  mockAuth.becomeUser.mockReturnValue(new Promise((done) => (become = done)))
  mockAuth.getAuthToken.mockReturnValue('staffs-own')
  mockAuth.refreshUser.mockResolvedValue(staff)
  open('/courses/one?show-as-user=a+b@example.com#access_token=staffs-own')

  let seen: any
  const Page = () => {
    seen = useViewer().viewer
    return null
  }
  const page = (
    <React.StrictMode>
      <ViewerProvider>
        <Page />
      </ViewerProvider>
    </React.StrictMode>
  )
  const {rerender} = render(page)
  // The cookie changing is what runs it again.
  mockAuth.getAuthToken.mockReturnValue('another')
  rerender(page)
  await act(async () => {})
  expect(mockAuth.becomeUser).toHaveBeenCalledTimes(1)
  expect(mockAuth.refreshUser).not.toHaveBeenCalled()

  mockAuth.refreshUser.mockResolvedValue(member)
  await act(async () => become(member))
  await waitFor(() => expect(seen).toEqual(member))
})

test('someone signed in already leaves no sign-in behind', async () => {
  mockAuth.getAuthToken.mockReturnValue('theirs')
  mockAuth.refreshUser.mockResolvedValue(member)
  open('/lessons/one#access_token=unused')
  render(
    <ViewerProvider>
      <i />
    </ViewerProvider>,
  )
  await waitFor(() => expect(signInReturn()).toBe(''))
  expect(mockAuth.refreshUser).toHaveBeenCalledWith(true, 'theirs')
})

test('a refusal on any other page ends the wait', async () => {
  mockAuth.becomeUser.mockRejectedValue(new Error('no'))
  open('/courses/one?show-as-user=a@example.com#access_token=staffs-own')
  let loading: boolean | undefined
  const Page = () => {
    loading = useViewer().loading
    return null
  }
  render(
    <ViewerProvider>
      <Page />
    </ViewerProvider>,
  )
  expect(loading).toBe(true)
  await waitFor(() => expect(loading).toBe(false))
})
