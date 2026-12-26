/** @jest-environment jsdom */
import * as React from 'react'
import {render, screen} from '@testing-library/react'
import axios from 'axios'
import DiscordPage from '@/pages/discord'
import CallbackPage from '@/pages/discord/callback'

const mockViewer = {viewer: null as null | {name: string; avatar_url: string}}
jest.mock('@/context/viewer-context', () => ({useViewer: () => mockViewer}))
jest.mock('@/lib/logging', () => ({
  withSSRLogging: (handler: unknown) => handler,
}))
jest.mock('@/utils/auth', () => ({getTokenFromCookieHeaders: jest.fn()}))
jest.mock('@/utils/get-access-token-from-cookie', () => ({
  __esModule: true,
  default: () => 'abc',
}))
jest.mock('next/navigation', () => ({useRouter: () => ({push: jest.fn()})}))
jest.mock('next/router', () => ({
  useRouter: () => ({push: jest.fn(), query: {code: 'a-code'}}),
}))
jest.mock('next/legacy/image', () => () => null)

beforeEach(() => {
  process.env.NEXT_PUBLIC_DISCORD_AUTHORIZE = 'https://discord.example/'
})
afterEach(() => jest.restoreAllMocks())

test.each([
  ['has not loaded', null],
  ['has', {name: 'Ada', avatar_url: 'https://image.example/a.png'}],
])('the invitation shows when the viewer %s', (_name, viewer) => {
  mockViewer.viewer = viewer
  render(<DiscordPage />)
  expect(
    screen.getByRole('link', {name: /Join egghead on Discord/}),
  ).toBeTruthy()
})

test('says so when connecting the account fails', async () => {
  jest.spyOn(axios, 'post').mockRejectedValue(new Error('Refused'))
  render(<CallbackPage />)
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /couldn't connect your Discord account/,
  )
  expect(screen.queryByText('Please wait!')).toBeNull()
})

test('says it may still go through when it takes too long', async () => {
  const post = jest
    .spyOn(axios, 'post')
    .mockRejectedValue(
      Object.assign(new Error('timeout'), {code: 'ECONNABORTED'}),
    )
  render(<CallbackPage />)
  const {textContent} = await screen.findByRole('alert')
  expect(textContent).toMatch(/may still go through/)
  expect(textContent).not.toMatch(/couldn't connect/)
  expect(post.mock.calls[0][2]).toEqual({timeout: 30000})
})

test('says when it worked', async () => {
  jest.spyOn(axios, 'post').mockResolvedValue({
    data: {discordUser: {username: 'ada', discriminator: '1', email: 'a@b.c'}},
  })
  render(<CallbackPage />)
  expect(await screen.findByText(/has been updated/)).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})
