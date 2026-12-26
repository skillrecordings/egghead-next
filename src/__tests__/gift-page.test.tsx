import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer, type Server} from 'http'
import type {AddressInfo} from 'net'
import {logEvent} from '@/utils/structured-log'

jest.mock('@/lib/logging', () => ({
  withSSRLogging: (handler: unknown) => handler,
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@/utils/analytics', () => ({}))
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: {email: 'member@example.com'}}),
}))
jest.mock('next/router', () => ({useRouter: () => ({})}))
jest.mock('next/legacy/image', () => () => null)

const gift = {
  guid: 'a-gift',
  claimed: false,
  claim_url: 'https://rails.example/claim',
  duration_months: 12,
}
type Answer = {status: number; body?: string; headers?: Record<string, string>}
const fromRails = {'x-request-id': 'abc', 'content-type': 'application/json'}

let rails: Server
let answer: Answer | 'hang up'
let asked: {url?: string; authorization?: string}[]
let page: typeof import('@/pages/gifts/claim/[guid]')
let html: string

beforeAll(async () => {
  rails = createServer((req, res) => {
    asked.push({url: req.url, authorization: req.headers.authorization})
    if (answer === 'hang up') return void req.socket.destroy()
    res.writeHead(answer.status, answer.headers ?? fromRails)
    res.end(answer.body)
  })
  await new Promise<void>((done) => rails.listen(0, '127.0.0.1', done))
  process.env.NEXT_PUBLIC_AUTH_DOMAIN = `http://127.0.0.1:${
    (rails.address() as AddressInfo).port
  }`
  page = require('@/pages/gifts/claim/[guid]')
})
afterAll(() => new Promise((done) => rails.close(done)))
beforeEach(() => {
  jest.clearAllMocks()
  asked = []
})

const token = require('@/config').ACCESS_TOKEN_KEY
async function open(guid = 'a-gift', cookie = `${token}=abc`) {
  const res = {statusCode: 200}
  const {props} = (await page.getServerSideProps({
    req: {headers: {cookie}},
    res,
    query: {guid},
  } as any)) as {props: any}
  html = renderToStaticMarkup(<page.default {...props} />)
  return {status: res.statusCode, props}
}

const heading = () => /<h1[^>]*>([^<]*)/.exec(html)?.[1]
const support = 'href="mailto:support@egghead.io"'
const logIn = 'You must be logged in to claim a membership token'

test('a gift that can be claimed', async () => {
  answer = {status: 200, body: JSON.stringify(gift)}
  expect(await open()).toEqual({status: 200, props: {gift}})
  expect(asked).toEqual([
    {url: '/api/v1/gifts/a-gift', authorization: 'Bearer abc'},
  ])
  expect(html).toContain('Claim Your Membership for')
})

test('a gift somebody has claimed', async () => {
  answer = {status: 200, body: JSON.stringify({...gift, claimed: true})}
  await open()
  expect(heading()).toBe('This membership token has already been claimed')
})

test('nobody signed in: asks them to, without asking Rails', async () => {
  await open('a-gift', '')
  expect(heading()).toBe(logIn)
  expect(asked).toEqual([])
})

test.each([
  [401, '{"error":"You need to sign in"}'],
  [403, undefined],
])(
  'a sign-in Rails refuses (%p): asks them to sign in',
  async (status, body) => {
    answer = {status, body}
    expect((await open()).status).toBe(200)
    expect(heading()).toBe(logIn)
    expect(html).toContain('href="/login"')
    expect(logEvent).not.toHaveBeenCalled()
  },
)

test.each([
  [404, '{"not_found":true}'],
  [200, ''],
  [200, '{}'],
])('no such gift (%p %p)', async (status, body) => {
  answer = {status, body}
  expect((await open()).status).toBe(404)
  expect(heading()).toBe('We can’t find this gift')
  expect(html).toContain(support)
  expect(html).not.toContain('<button')
})

test.each<[string, number | null, Answer | 'hang up']>([
  ['Rails is broken', 500, {status: 500, body: 'Oops'}],
  ['too many tries', 429, {status: 429}],
  [
    'something before Rails refuses',
    403,
    {status: 403, body: '<html>', headers: {}},
  ],
  [
    'a page in front of Rails, with a 200',
    200,
    {status: 200, body: '<html>Back soon', headers: {}},
  ],
  [
    'a page in front of Rails, with a 404',
    404,
    {status: 404, body: '<html>Back soon', headers: {}},
  ],
  ['no answer', null, 'hang up'],
])('%s: says to try again, not to sign in', async (_name, status, given) => {
  answer = given
  expect((await open()).status).toBe(503)
  expect(heading()).toBe('We couldn’t open your gift just now')
  expect(html).toContain('Try again in a moment.')
  expect(html).toContain(support)
  expect(html).not.toContain('/login')
  expect(logEvent).toHaveBeenCalledWith('warn', 'gift.load.failed', {status})
})

test("a gift's address can't ask Rails for anything else", async () => {
  answer = {status: 404}
  await open('../users/current?a=b')
  expect(asked[0].url).toBe('/api/v1/gifts/..%2Fusers%2Fcurrent%3Fa%3Db')
})
