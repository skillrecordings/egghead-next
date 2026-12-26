import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer, type Server} from 'http'
import type {AddressInfo} from 'net'

jest.mock('@/lib/logging', () => ({
  withSSRLogging: (handler: unknown) => handler,
}))
jest.mock('@/utils/analytics', () => ({}))
jest.mock('@/context/viewer-context', () => ({useViewer: () => ({})}))
jest.mock('@/app/_trpc/client', () => ({trpc: {}}))
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next/navigation', () => ({useRouter: () => ({})}))

const headers = {'x-request-id': 'abc', 'content-type': 'application/json'}
type Answer = {status: number; body?: string; headers?: Record<string, string>}
let rails: Server
let answer: Answer
let asked: number
const token = require('@/config').ACCESS_TOKEN_KEY

beforeAll(async () => {
  rails = createServer((_req, res) => {
    asked++
    res.writeHead(answer.status, answer.headers ?? headers)
    res.end(answer.body)
  })
  await new Promise<void>((done) => rails.listen(0, '127.0.0.1', done))
  process.env.NEXT_PUBLIC_AUTH_DOMAIN = `http://127.0.0.1:${
    (rails.address() as AddressInfo).port
  }`
})
afterAll(() => new Promise((done) => rails.close(done)))
beforeEach(() => {
  asked = 0
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

const load = (page: any, cookie = `${token}=abc`) =>
  page.getServerSideProps({
    req: {headers: {cookie}},
    params: {token: 'a-link', guid: 'a-link'},
  })

describe.each([
  [
    'email change',
    () => require('@/pages/email-change-request/[token]'),
    {new_email: 'new@example.com', current_email: 'old@example.com'},
    {validToken: true},
    {validToken: false},
  ],
  [
    'ownership transfer',
    () => require('@/pages/account-ownership-transfer/[guid]'),
    {owner_email: 'owner@example.com'},
    {validInvite: true},
    {validInvite: false},
  ],
])('%s', (_name, find, body, good, bad) => {
  const show = async (cookie?: string) => {
    const page = find()
    const {props} = await load(page, cookie)
    return {props, html: renderToStaticMarkup(<page.default {...props} />)}
  }

  test('a link that works', async () => {
    answer = {status: 200, body: JSON.stringify(body)}
    const {props} = await show()
    expect(props).toMatchObject(good)
    expect(props).not.toHaveProperty('problem')
  })

  test.each<Answer>([
    {status: 404},
    {status: 410},
    {status: 422},
    {status: 403, body: '{"error":"You are not allowed"}'},
  ])('a link that is not, or no longer, for them: %p', async (given) => {
    answer = given
    const {props} = await show()
    expect(props).toMatchObject(bad)
    expect(props).not.toHaveProperty('problem')
  })

  test.each([
    [401, '{"error":"You need to sign in"}'],
    [403, undefined],
  ])('a sign-in Rails refuses (%p)', async (status, given) => {
    answer = {status, body: given}
    const {html} = await show()
    expect(html).toContain('href="/login"')
    expect(html).toContain('then open the link in your email again')
  })

  test('nobody signed in: the same, without asking Rails', async () => {
    const {html} = await show('')
    expect(html).toContain('then open the link in your email again')
    expect(asked).toBe(0)
  })

  test.each<[string, Answer]>([
    ['Rails is broken', {status: 500, body: 'Oops'}],
    ['too many tries', {status: 429}],
    ['something before Rails refuses', {status: 403, headers: {}}],
  ])('%s: says to try again', async (_case, given) => {
    answer = given
    const {html} = await show()
    expect(html).toContain('Try again in a moment')
    expect(html).not.toContain('/login')
  })
})

describe('/team', () => {
  const team = () => load(require('@/pages/team'))
  const login = {redirect: {destination: '/login', permanent: false}}

  test('a team', async () => {
    const accounts = {data: [{id: 7, capacity: 5, invite_token: 'abc'}]}
    answer = {status: 200, body: JSON.stringify({data: {accounts}})}
    expect((await team()).props.team).toMatchObject({accountId: 7})
  })

  test('a sign-in Rails refuses goes to the sign-in form', async () => {
    answer = {
      status: 403,
      headers: {'x-request-id': 'abc', 'content-type': 'text/html'},
    }
    expect(await team()).toEqual(login)
  })

  test('nobody signed in: the same, without asking Rails', async () => {
    expect(await load(require('@/pages/team'), '')).toEqual(login)
    expect(asked).toBe(0)
  })

  test.each<[string, Answer]>([
    [
      'a member with no team',
      {status: 200, body: '{"data":{"accounts":{"data":[]}}}'},
    ],
    ['Rails is broken', {status: 500, body: '{}'}],
    [
      'a rule about this member',
      {status: 403, body: '{"error":"You are not allowed"}'},
    ],
    [
      'a GraphQL rule about this member',
      {status: 403, body: '{"errors":[{"message":"You are not allowed"}]}'},
    ],
  ])('%s: as before', async (_case, given) => {
    answer = given
    expect(await team()).toEqual({props: {error: true}})
  })
})
