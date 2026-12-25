/**
 * @jest-environment node
 */
import http from 'http'
import type {AddressInfo} from 'net'
import {inspect} from 'util'
import type {AxiosStatic} from 'axios'

jest.mock('@/server/prisma', () => ({prisma: {}}))

const TOKEN = 'made-up-token-7f3a'
const COOKIE = 'made-up-session-91c2'
const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const

let server: http.Server
let origin: string
let axios: AxiosStatic
let sentTokens: Array<string | undefined>
let drop: boolean
let logged: unknown[][]
const env = {...process.env}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    sentTokens.push(req.headers.authorization)
    if (drop || req.url === '/drop') return void req.socket.destroy()
    if (req.url === '/slow') return
    res.writeHead(500, {
      'content-type': 'application/json',
      connection: 'close',
      'set-cookie': `_session=${COOKIE}`,
    })
    res.end(JSON.stringify({error: 'upstream said no'}))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  // Read as the routes load.
  process.env.NEXT_PUBLIC_AUTH_DOMAIN = origin
  process.env.NEXT_PUBLIC_CLIENT_ID = 'made-up-client'
  axios = require('axios')
})

afterAll(async () => {
  process.env = env
  await new Promise((done) => server.close(done))
})

beforeEach(() => {
  sentTokens = []
  drop = false
  logged = []
  METHODS.forEach((method) =>
    jest.spyOn(console, method).mockImplementation((...args) => {
      logged.push(args)
    }),
  )
})

afterEach(() => jest.restoreAllMocks())

/** Every way a value could reach a log: printed, printed in full, or as JSON. */
function everyPrint(value: unknown): string {
  const cause = value instanceof Error ? value.cause : undefined
  return [
    inspect(value),
    inspect(value, {depth: Infinity}),
    JSON.stringify(value),
    JSON.stringify({...(value as object)}),
    cause ? everyPrint(cause) : '',
  ].join('\n')
}

function expectNothingPrivate(printed: string) {
  expect(printed).not.toContain(TOKEN)
  expect(printed).not.toContain(COOKIE)
}

it('logs a failed tRPC call without the request', async () => {
  const {NextRequest} = require('next/server')
  const {GET} = require('@/app/api/trpc/[trpc]/route')
  const {ACCESS_TOKEN_KEY} = require('@/utils/auth')

  const response = await GET(
    new NextRequest(`${origin}/api/trpc/user.accountsForCurrent`, {
      headers: {cookie: `${ACCESS_TOKEN_KEY}=${TOKEN}`},
    }),
  )

  expect(response.status).toBe(500)
  expect(sentTokens).toEqual([`Bearer ${TOKEN}`])
  expectNothingPrivate(logged.flat().map(everyPrint).join('\n'))
  expect(logged.flat()).toContain(
    JSON.stringify({
      event: 'trpc.internal_error',
      code: 'INTERNAL_SERVER_ERROR',
      path: 'user.accountsForCurrent',
      error_name: 'Error',
      upstream_status: 500,
    }),
  )
})

it('says what kind of error it was without quoting the cookie', async () => {
  const {NextRequest} = require('next/server')
  const {GET} = require('@/app/api/trpc/[trpc]/route')

  await GET(
    new NextRequest(`${origin}/api/trpc/healthcheck`, {
      headers: {cookie: `eh_user=${TOKEN}`},
    }),
  )

  expect(logged.flat()).toContain(
    JSON.stringify({
      event: 'trpc.internal_error',
      code: 'INTERNAL_SERVER_ERROR',
      error_name: 'SyntaxError',
    }),
  )
  expect(logged.flat().join('\n')).not.toContain(TOKEN.slice(0, 8))
})

it("logs a failed connection's code", async () => {
  const {NextRequest} = require('next/server')
  const {GET} = require('@/app/api/trpc/[trpc]/route')
  const {ACCESS_TOKEN_KEY} = require('@/utils/auth')
  drop = true

  await GET(
    new NextRequest(`${origin}/api/trpc/user.accountsForCurrent`, {
      headers: {cookie: `${ACCESS_TOKEN_KEY}=${TOKEN}`},
    }),
  )

  expect(logged.flat()).toContain(
    JSON.stringify({
      event: 'trpc.internal_error',
      code: 'INTERNAL_SERVER_ERROR',
      path: 'user.accountsForCurrent',
      error_name: 'Error',
      error_code: 'ECONNRESET',
    }),
  )
  expectNothingPrivate(logged.flat().map(everyPrint).join('\n'))
})

it('logs a caught error in another route without the request', async () => {
  const {current} = require('@/pages/api/users/current')
  const res: any = {setHeader: jest.fn(), json: jest.fn(), end: jest.fn()}
  res.status = jest.fn(() => res)

  await current(
    {
      method: 'GET',
      headers: {authorization: `Bearer ${TOKEN}`, host: 'egghead.io'},
      query: {},
    },
    res,
  )

  expect(res.status).toHaveBeenCalledWith(500)
  expect(sentTokens).toEqual([`Bearer ${TOKEN}`])
  // It still logs the error itself, and the message is still there to read.
  expect(logged).toContainEqual([
    'Error fetching user:',
    expect.objectContaining({
      message: 'Request failed with status code 500',
    }),
  ])
  expectNothingPrivate(logged.flat().map(everyPrint).join('\n'))
})

describe.each([
  ['the shared axios', () => axios],
  ['an instance made with axios.create()', () => axios.create()],
])('an error from %s', (_name, client) => {
  it.each([
    ['a 500 answer', '/', 5000, 'Request failed with status code 500'],
    ['a dropped connection', '/drop', 5000, 'socket hang up'],
    ['no answer in time', '/slow', 100, 'timeout of 100ms exceeded'],
  ])('shows no request for %s', async (_kind, path, timeout, message) => {
    const error = await client()
      .get(origin + path, {
        headers: {Authorization: `Bearer ${TOKEN}`},
        timeout,
      })
      .catch((caught: unknown) => caught)

    expect(sentTokens).toEqual([`Bearer ${TOKEN}`])
    expect(error).toMatchObject({message, isAxiosError: true})
    expectNothingPrivate(everyPrint(error))
    expectNothingPrivate(everyPrint(new Error('outer', {cause: error})))
  })

  it('still gives code the status, the answer and the request', async () => {
    const error: any = await client()
      .get(origin, {headers: {Authorization: `Bearer ${TOKEN}`}})
      .catch((caught: unknown) => caught)

    expect(axios.isAxiosError(error)).toBe(true)
    expect(error.response.status).toBe(500)
    expect(error.response.data).toEqual({error: 'upstream said no'})
    expect(error.config.url).toBe(origin)
    expect(error.request).toBeDefined()
  })
})
