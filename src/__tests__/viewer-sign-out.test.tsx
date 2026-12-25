/**
 * @jest-environment jsdom
 */
import * as React from 'react'
import {act, render} from '@testing-library/react'

import {ViewerProvider, useViewer} from '@/context/viewer-context'

const mockSignOut = jest.fn(() => new Promise(() => {}))
const mockLogout = jest.fn(() => new Promise(() => {}))

jest.mock('@/utils/auth', () => ({
  __esModule: true,
  ACCESS_TOKEN_KEY: 'token',
  default: jest.fn().mockImplementation(() => ({
    signOut: () => mockSignOut(),
    logout: () => mockLogout(),
    getAuthToken: () => undefined,
    getLocalUser: () => null,
    isAuthenticated: () => false,
    monitor: () => undefined,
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

test('signing out goes through signOut, once', async () => {
  let viewer: any
  const Page = () => {
    viewer = useViewer()
    return null
  }
  render(
    <ViewerProvider>
      <Page />
    </ViewerProvider>,
  )
  expect(mockSignOut).not.toHaveBeenCalled()

  await act(async () => viewer.logout())

  expect(mockSignOut).toHaveBeenCalledTimes(1)
  expect(mockLogout).not.toHaveBeenCalled()
})
