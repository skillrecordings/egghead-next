/** @jest-environment jsdom */
import * as React from 'react'
import {fireEvent, render, screen, waitFor} from '@testing-library/react'
import axios from 'axios'
import toast from 'react-hot-toast'
import EmailChangeRequest from '@/pages/email-change-request/[token]'
import AccountOwnershipTransfer from '@/pages/account-ownership-transfer/[guid]'

const mockReplace = jest.fn()
jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: {success: jest.fn(), error: jest.fn()},
}))
jest.mock('@/lib/logging', () => ({
  withSSRLogging: (handler: unknown) => handler,
}))
jest.mock('@/utils/analytics', () => ({track: jest.fn()}))
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({setViewerEmail: jest.fn()}),
}))
jest.mock('@/utils/get-access-token-from-cookie', () => ({
  __esModule: true,
  default: () => 'abc',
}))
jest.mock('next/navigation', () => ({useRouter: () => ({push: jest.fn()})}))
jest.mock('next/router', () => ({
  useRouter: () => ({
    replace: mockReplace,
    query: {token: 'a-link', guid: 'a-link'},
  }),
}))

beforeEach(() => jest.clearAllMocks())
afterEach(() => jest.restoreAllMocks())

describe.each([
  [
    'email change',
    <EmailChangeRequest
      validToken
      newEmail="new@example.com"
      currentEmail="old@example.com"
    />,
  ],
  [
    'ownership transfer',
    <AccountOwnershipTransfer validInvite ownerEmail="owner@example.com" />,
  ],
])('confirming: %s', (_name, page) => {
  const confirm = () => {
    render(page)
    fireEvent.click(screen.getByRole('button', {name: 'Confirm'}))
  }

  test('works', async () => {
    jest
      .spyOn(axios, 'patch')
      .mockResolvedValue({data: {success: true, new_email: 'new@example.com'}})
    confirm()
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith('/user/profile'),
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  test.each<[number | undefined, RegExp, unknown?]>([
    [404, /no longer valid|has been used or has expired/],
    [400, /no longer valid|has been used or has expired/],
    [409, /no longer valid|has been used or has expired/],
    [
      403,
      /no longer valid|has been used or has expired/,
      {error: 'You are not allowed'},
    ],
    [403, /^Please sign in, then open the link in your email again/],
    [500, /Try again in a moment/],
    [undefined, /Try again in a moment/],
  ])('fails with %p', async (status, message, data = '') => {
    jest
      .spyOn(axios, 'patch')
      .mockRejectedValue(
        status ? {response: {status, data}} : new Error('No answer'),
      )
    confirm()
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(message),
        expect.anything(),
      ),
    )
    expect(mockReplace).not.toHaveBeenCalled()
  })
})
