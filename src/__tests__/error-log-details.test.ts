/**
 * @jest-environment node
 */
import {readFileSync} from 'fs'
import http from 'http'
import type {AddressInfo} from 'net'
import {join} from 'path'
import {inspect} from 'util'
import type {AxiosStatic} from 'axios'

jest.mock('@/server/prisma', () => ({prisma: {}}))

const TOKEN = 'made-up-token-7f3a'
const COOKIE = 'made-up-session-91c2'
const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const

let server: http.Server
let origin: string
let axios: AxiosStatic
// The newer copy that comes with Typesense and Slack.
let newerAxios: AxiosStatic
const newerAxiosPath = require.resolve('axios', {
  paths: [require.resolve('typesense')],
})
let sentTokens: Array<string | undefined>
let drop: boolean
let logged: unknown[][]
const env = {...process.env}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    sentTokens.push(req.headers.authorization)
    if (drop || req.url === '/drop') return void req.socket.destroy()
    if (req.url === '/slow') return
    res.writeHead(req.url === '/graphql' ? 403 : 500, {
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
  newerAxios = require(newerAxiosPath)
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

it('logs a refused GraphQL call without its request', async () => {
  const {NextRequest} = require('next/server')
  const {POST} = require('@/app/api/trpc/[trpc]/route')
  const {ACCESS_TOKEN_KEY} = require('@/utils/auth')
  const {ASK_CONTACT_EMAIL} = require('@/lib/anonymous-input-limits')

  await POST(
    new NextRequest(`${origin}/api/trpc/user.contactIdForEmail`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `${ACCESS_TOKEN_KEY}=${TOKEN}`,
      },
      body: JSON.stringify({json: {email: ASK_CONTACT_EMAIL}}),
    }),
  )

  expect(sentTokens).toEqual([`Bearer ${TOKEN}`])
  const call = logged
    .flat()
    .map((line) => JSON.parse(String(line)))
    .find(({event}) => event === 'trpc.call')
  expect(call).toMatchObject({
    path: 'user.contactIdForEmail',
    error_message: 'GraphQL Error (Code: 403)',
    upstream_status: 403,
    auth_has_access_cookie: true,
  })
  const printed = logged.flat().join('\n')
  expect(printed).not.toContain(TOKEN.slice(0, 8))
  expect(printed).not.toContain(ASK_CONTACT_EMAIL)
})

it('shows no request for a failed Slack call', async () => {
  const {WebClient} = require('@slack/web-api')
  const {postToSlack} = require('@/lib/slack')
  const webClient = new WebClient(TOKEN, {
    slackApiUrl: `${origin}/drop`,
    allowAbsoluteUrls: false,
    retryConfig: {retries: 0},
  })
  // Slack adds the method to the address, and the server drops only /drop.
  webClient.axios.interceptors.request.use((config: any) => ({
    ...config,
    baseURL: undefined,
    url: `${origin}/drop`,
  }))

  const error = await postToSlack({webClient, channel: 'c', attachments: []})
    .then(() => undefined)
    .catch((caught: unknown) => caught)

  expect(sentTokens).toEqual([`Bearer ${TOKEN}`])
  expect(error).toMatchObject({
    message: 'A request error occurred: socket hang up',
  })
  expect(logged.flat()).toContain(error)
  expectNothingPrivate(logged.flat().map(everyPrint).join('\n'))
})

it('shows no request for a failed Typesense call', async () => {
  const Typesense = require('typesense')
  const {hostname, port} = new URL(origin)
  const client = new Typesense.Client({
    nodes: [{host: hostname, port, protocol: 'http'}],
    apiKey: TOKEN,
    connectionTimeoutSeconds: 0.1,
    numRetries: 0,
    logLevel: 'silent',
  })
  client.apiCall.uriFor = () => `${origin}/drop`

  const error = await client
    .collections('courses')
    .documents('1')
    .delete()
    .catch((caught: unknown) => caught)

  expect(error).toMatchObject({message: 'socket hang up', isAxiosError: true})
  expect(error.config.headers['X-TYPESENSE-API-KEY']).toBe(TOKEN)
  expectNothingPrivate(everyPrint(error))
})

// Node's require loads the first, so the tests here only run that one.
it.each([
  'dist/node/axios.cjs',
  'dist/browser/axios.cjs',
  'lib/core/AxiosError.js',
])('has the patch in %s of the newer axios', (file) => {
  const source = readFileSync(join(newerAxiosPath, '../../..', file), 'utf8')

  expect(source.match(/ keepOutOfLogs\((this|axiosError)\);/g)).toHaveLength(2)
  expect(source).not.toMatch(/toJSONObject\(this\.config\)/)
})

it('keeps the request hidden when the newer axios copies an error', async () => {
  const {AxiosError} = newerAxios as any
  const first = await newerAxios
    .get(origin, {headers: {Authorization: `Bearer ${TOKEN}`}})
    .catch((caught: unknown) => caught)
  const copy = AxiosError.from(first)

  expect(copy.config.headers.Authorization).toBe(`Bearer ${TOKEN}`)
  expect(copy.status).toBe(500)
  expectNothingPrivate(everyPrint(copy))
})

describe.each([
  ['the shared axios', () => axios],
  ['the newer axios', () => newerAxios],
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
