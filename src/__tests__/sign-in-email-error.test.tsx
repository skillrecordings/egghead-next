/** @jest-environment jsdom */
import * as React from 'react'
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react'
import LoginForm from '@/pages/login'
import Confirm from '@/pages/confirm'
import CreateAccount from '@/components/pages/landing/create-account'

const mockRequest = jest.fn()
const mockPush = jest.fn()
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({requestSignInEmail: mockRequest}),
}))
jest.mock('@/utils/analytics', () => ({
  __esModule: true,
  default: {},
  track: jest.fn(),
}))
jest.mock('next/router', () => ({
  useRouter: () => ({push: mockPush, query: {}}),
}))
jest.mock('@/components/pages/lessons/code-link', () => ({
  IconGithub: () => null,
}))
jest.mock('@/components/external-tracked-link', () => ({
  __esModule: true,
  default: () => null,
}))

const EMAIL = 'someone@example.com'

beforeEach(() => {
  jest.useFakeTimers()
  mockRequest.mockReset()
  mockPush.mockReset()
})
afterEach(() => jest.useRealTimers())

const ask = async (form: React.ReactElement) => {
  const {container} = render(form)
  // The login form opens its email box after a moment.
  act(() => {
    jest.advanceTimersByTime(3000)
  })
  jest.useRealTimers()
  fireEvent.change(container.querySelector('input[type="email"]')!, {
    target: {value: EMAIL},
  })
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith(EMAIL))
}

const forms: [string, React.ReactElement][] = [
  ['login', <LoginForm />],
  ['create account', <CreateAccount location="header" />],
]

test.each(forms)('%s: says when the limit is reached', async (_, form) => {
  mockRequest.mockRejectedValueOnce({response: {status: 429}})
  await ask(form)

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Too many sign-in emails requested. Please try again in an hour, or email support@egghead.io.',
  )
  expect(mockPush).not.toHaveBeenCalled()
})

// A network error has no response at all.
test.each(
  forms.flatMap(([name, form]) => [
    [name, form, {response: {status: 422}}] as const,
    [name, form, new Error('Network Error')] as const,
  ]),
)('%s: says so when it fails any other way', async (_, form, error) => {
  mockRequest.mockRejectedValueOnce(error)
  await ask(form)

  expect((await screen.findByRole('alert')).textContent).toBe(
    "We couldn't send your sign-in link. Please reload the page and try again, or email support@egghead.io.",
  )
})

test.each(forms)('%s: shows no error when it is sent', async (name, form) => {
  mockRequest.mockResolvedValueOnce(undefined)
  await ask(form)

  if (name === 'login')
    expect(await screen.findByText('Email Sent')).toBeTruthy()
  else {
    await waitFor(() => expect(mockPush).toHaveBeenCalled())
    // The next page says who it went to, and its address doesn't.
    expect(mockPush.mock.calls).toEqual([['/confirm']])
    render(<Confirm />)
    expect(document.body.textContent).toContain(`(${EMAIL})`)
  }
  expect(screen.queryByRole('alert')).toBeNull()
})
