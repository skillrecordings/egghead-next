import {createServer, type Server} from 'http'
import type {AddressInfo} from 'net'

const mockLogin = jest.fn()
const mockAddRole = jest.fn()
const mockSay = jest.fn()
const mockDestroy = jest.fn()
const mockLogEvent = jest.fn()
let mockReady = true
// Roles and channels come after logging in, just before `ready`.
jest.mock('discord.js', () => ({
  Client: class extends require('events') {
    arrived = false
    login = async (token: string) => {
      mockAsked.push('our bot')
      await mockLogin(token)
      setTimeout(() => {
        this.arrived = mockReady
        if (mockReady) (this as any).emit('ready')
      }, 50)
    }
    destroy = mockDestroy
    member = async (id: string) => ({
      id,
      roles: {
        add: async (role: string) => {
          if (!this.arrived) throw new TypeError('INVALID_TYPE')
          return mockAddRole(role)
        },
        remove: jest.fn(),
      },
    })
    guilds = {cache: {get: () => ({members: {fetch: this.member}})}}
    channels = {
      cache: {get: () => (this.arrived ? {send: mockSay} : undefined)},
    }
  },
}))
jest.mock('@/utils/structured-log', () => ({
  logEvent: (...args: unknown[]) => mockLogEvent(...args),
}))
jest.mock('@/lib/logging', () => ({
  withPagesApiLogging: (handler: unknown) => handler,
}))

const token = require('@/config').ACCESS_TOKEN_KEY
const member = {id: 7, is_pro: true, email: 'me@example.com'}
let server: Server
let mockAsked: string[]
let refuse: string | undefined
let discord: any

beforeAll(async () => {
  server = createServer((req, res) => {
    mockAsked.push(`${req.method} ${req.url}`)
    const refused = refuse && req.url?.includes(refuse)
    res.writeHead(refused ? 403 : 200, {'content-type': 'application/json'})
    const answer = req.url?.includes('/users/@me')
      ? {id: 'ada'}
      : req.url?.includes('/oauth2/token')
      ? {token_type: 'Bearer', access_token: 'theirs'}
      : member
    res.end(refused ? '{"error":"no"}' : JSON.stringify(answer))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const here = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  process.env.NEXT_PUBLIC_AUTH_DOMAIN = here
  process.env.DISCORD_API_BASE = `${here}/discord`
  process.env.DISCORD_EGGHEAD_MEMBER_ROLE_ID = 'members'
  discord = require('@/pages/api/discord').default
})
afterAll(() => new Promise((done) => server.close(done)))
beforeEach(() => {
  jest.clearAllMocks()
  mockAsked = []
  refuse = undefined
  mockReady = true
})

async function connect(body: unknown = {code: 'a-code'}, signedIn = true) {
  const res: any = {}
  res.status = jest.fn(() => res)
  res.json = jest.fn(() => res)
  res.end = jest.fn(() => res)
  const cookie = signedIn ? `${token}=abc` : ''
  await discord({method: 'POST', body, headers: {cookie}}, res)
  return {
    status: res.status.mock.calls[0][0],
    body: res.json.mock.calls[0]?.[0],
  }
}

test('a member who is signed in', async () => {
  const {status, body} = await connect()
  expect(status).toBe(200)
  expect(body).toMatchObject({
    discordUser: {id: 'ada'},
    eggheadUser: {id: 7},
    discordMember: {id: 'ada'},
  })
  expect(mockAsked).toEqual([
    'GET /api/v1/users/current',
    'POST /discord/oauth2/token',
    'GET /discord/users/@me',
    'our bot',
    'PUT /api/v1/users/7',
  ])
  expect(mockAddRole).toHaveBeenCalledWith('members')
  expect(mockSay).toHaveBeenCalledTimes(1)
  expect(mockDestroy).toHaveBeenCalledTimes(1)
  expect(mockLogEvent).not.toHaveBeenCalled()
})

test.each<[string, unknown, boolean]>([
  ['nobody signed in', {code: 'a-code'}, false],
  ['no code', {}, true],
  ['no body', undefined, true],
  ['a code that is not text', {code: {a: 1}}, true],
])('%s: asks nobody', async (_name, body, signedIn) => {
  // `undefined` would be the default.
  expect((await connect(body ?? null, signedIn)).status).toBe(405)
  expect(mockAsked).toEqual([])
})

test('a sign-in Rails refuses: the code can still be used', async () => {
  refuse = '/users/current'
  expect((await connect()).status).toBe(500)
  expect(mockAsked).toEqual(['GET /api/v1/users/current'])
})

test('a code Discord refuses: our bot stays out of it', async () => {
  refuse = '/oauth2/token'
  expect((await connect()).status).toBe(500)
  expect(mockAsked).not.toContain('our bot')
})

test('a greeting that fails: they are connected all the same', async () => {
  mockSay.mockRejectedValueOnce(new Error('Missing Access'))
  expect((await connect()).status).toBe(200)
  expect(mockAddRole).toHaveBeenCalledWith('members')
  expect(mockLogEvent.mock.calls).toEqual([
    ['warn', 'discord.greeting_failed', {error: 'Missing Access'}],
  ])
  expect(mockDestroy).toHaveBeenCalledTimes(1)
})

test.each([
  [
    'request to https://discord.com/api/v7/guilds/1/members/ada failed, reason: ECONNRESET',
    'request to [url] failed, reason: ECONNRESET',
  ],
  [
    'Unexpected token < in JSON in "https://discord.com/api/users/ada"',
    'Unexpected token < in JSON in "[url]"',
  ],
])('keeps addresses out of the log: %s', async (message, logged) => {
  mockAddRole.mockRejectedValueOnce(new Error(message))
  expect((await connect()).status).toBe(500)
  mockSay.mockRejectedValueOnce(new Error(message))
  expect((await connect()).status).toBe(200)
  expect(mockLogEvent.mock.calls).toEqual([
    ['error', 'discord.connect_failed', {step: 'role', error: logged}],
    ['warn', 'discord.greeting_failed', {error: logged}],
  ])
})

test('keeps what an answer said out of the log', async () => {
  const error = new Error('"{id: ada..." is not valid JSON in "https://a.b/c"')
  mockAddRole.mockRejectedValueOnce(Object.assign(error, {response: {}}))
  expect((await connect()).status).toBe(500)
  expect(mockLogEvent.mock.calls).toEqual([
    ['error', 'discord.connect_failed', {step: 'role'}],
  ])
})

test('a bot that never gets ready', async () => {
  mockReady = false
  const later = global.setTimeout
  const timer = jest
    .spyOn(global, 'setTimeout')
    .mockImplementation(((run: () => void, ms?: number) =>
      later(run, ms === 30_000 ? 100 : ms)) as typeof setTimeout)
  const {status} = await connect()
  timer.mockRestore()

  expect(status).toBe(500)
  expect(mockLogEvent.mock.calls).toEqual([
    [
      'error',
      'discord.connect_failed',
      {step: 'bot', error: 'Our Discord bot was not ready in time'},
    ],
  ])
  expect(mockDestroy).toHaveBeenCalledTimes(1)
})

test('a bot that is refused', async () => {
  mockLogin.mockRejectedValueOnce(new Error('TOKEN_INVALID'))
  expect((await connect()).status).toBe(500)
  expect(mockDestroy).toHaveBeenCalledTimes(1)
})

test('keeps an answer that was no good out of the log', async () => {
  refuse = '/oauth2/token'
  await connect()
  expect(mockLogEvent.mock.calls).toEqual([
    ['error', 'discord.connect_failed', {step: 'discord code', status: 403}],
  ])
})
