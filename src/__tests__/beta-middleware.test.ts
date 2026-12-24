import {execFileSync} from 'node:child_process'
import {NextRequest} from 'next/server'
import {unstable_doesMiddlewareMatch} from 'next/experimental/testing/server'
import {config, middleware} from '@/middleware'
import {getMiddlewareResponse} from '@/server/get-middleware-response'
import {getCanonicalContentQueryRedirect} from '@/server/content-query-canonicalization'
import {getCanonicalSearchQueryRedirect} from '@/server/search-query-canonicalization'

jest.mock('@/server/get-middleware-response', () => ({
  getMiddlewareResponse: jest.fn(),
}))
jest.mock('@/server/content-query-canonicalization', () => ({
  getCanonicalContentQueryRedirect: jest.fn(),
}))
jest.mock('@/server/search-query-canonicalization', () => ({
  getCanonicalSearchQueryRedirect: jest.fn(),
}))

test('every config redirect excludes only beta and retains prior conditions', () => {
  // Jest doesn't transform .mjs. Load the actual config with Node's ESM loader.
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      String.raw`
    import assert from 'node:assert/strict'
    import configure, {excludeBeta} from './next.config.mjs'
    const config = configure('phase-production-build', {defaultConfig: {}})
    const rules = await config.redirects()
    const beta = {type: 'host', value: 'beta\\.egghead\\.io'}
    assert.ok(rules.some(rule => rule.source === '/api/v1/:all*'))
    assert.ok(rules.some(rule => rule.source === '/graphql'))
    for (const rule of rules) assert.deepEqual(rule.missing.at(-1), beta, rule.source)
    const prior = {type: 'header', key: 'x-example'}
    assert.deepEqual(excludeBeta({missing: [prior]}).missing, [prior, beta])
  `,
    ],
    {
      env: {
        ...process.env,
        NEXT_PUBLIC_DEPLOYMENT_URL: 'https://example.org',
        NEXT_PUBLIC_AUTH_DOMAIN: 'https://auth.example.org',
      },
    },
  )
})

const beta = 'beta.egghead.io'
const matches = (host: string, path: string) =>
  unstable_doesMiddlewareMatch({
    config,
    url: `https://${host}${path}`,
    headers: {host},
  })
const request = (host: string, path: string, method = 'GET') =>
  new NextRequest(`https://${host}${path}`, {method, headers: {host}})

beforeEach(() => {
  jest.clearAllMocks()
})

test.each([
  '/',
  '/courses/x',
  '/pricing',
  '/q',
  '/q/react',
  '/lessons/x',
  '/podcasts',
  '/favicon.ico',
  '/_next/static/a.js',
  '/api/v1/orders',
  '/graphql',
  '/.well-known/vercel/flags',
])('only beta expands middleware coverage for %s', (path) => {
  expect(matches(beta, path)).toBe(true)
  for (const host of [
    'egghead.io',
    'betaXegghead.io',
    'beta.egghead.io.example',
  ]) {
    expect(matches(host, path)).toBe(
      /^\/(pricing|q|courses|lessons)(\/|$)/.test(path),
    )
  }
})

test.each([
  ['GET', '/'],
  ['HEAD', '/favicon.ico'],
  ['GET', '/podcasts'],
  ['GET', '/q?tags=react&type=lesson&utm_medium=test&x=a%2Bb&x=&x=two+words'],
  ['GET', '/courses/a%20course?rc=123'],
  ['GET', '/courses/100%25-css'],
  ['GET', '/apiary'],
  ['GET', '//evil.example/x'],
  ['GET', '/\\evil.example'],
])(
  '%s %s stays on the fixed destination and skips normal processing',
  async (method, path) => {
    const req = request(beta, path, method)
    const response = await middleware(req)
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(
      'https://egghead.io' + req.nextUrl.pathname + req.nextUrl.search,
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(getCanonicalContentQueryRedirect).not.toHaveBeenCalled()
    expect(getCanonicalSearchQueryRedirect).not.toHaveBeenCalled()
    expect(getMiddlewareResponse).not.toHaveBeenCalled()
  },
)

test.each([
  ['GET', '/api'],
  ['GET', '//api/users/current'],
  ['GET', '/\\api/x'],
  ['GET', '/%61pi/v1/x'],
  ['GET', '/%2561pi/x'],
  ['GET', '/api%2Fusers'],
  ['GET', '//graphql'],
  ['GET', '/%5Capi/x'],
  ['GET', '/courses/%zz'],
  ['GET', '/courses/%FF'],
  ['GET', '/courses/%2525252541'],
  ['HEAD', '/api/'],
  ['GET', '/api/v1/orders'],
  ['POST', '/api/webhook'],
  ['GET', '/graphql?query=test'],
  ['GET', '/.well-known/vercel/flags'],
  ['POST', '/q'],
  ['OPTIONS', '/'],
  ['PUT', '/courses/x'],
  ['PATCH', '/pricing'],
  ['DELETE', '/favicon.ico'],
])(
  '%s %s stops on beta without a redirect or handler',
  async (method, path) => {
    const response = await middleware(request(beta, path, method))
    expect(response.status).toBe(410)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.has('location')).toBe(false)
    expect(response.headers.has('x-middleware-next')).toBe(false)
    expect(getMiddlewareResponse).not.toHaveBeenCalled()
    expect(getCanonicalContentQueryRedirect).not.toHaveBeenCalled()
  },
)

test.each(['egghead.io', 'betaXegghead.io', 'beta.egghead.io.example'])(
  '%s keeps the existing search pipeline',
  async (host) => {
    const req = request(host, '/q?type=podcast')
    await middleware(req)
    expect(getCanonicalContentQueryRedirect).toHaveBeenCalledWith(req)
    expect(getCanonicalSearchQueryRedirect).toHaveBeenCalledWith(req)
    expect(getMiddlewareResponse).toHaveBeenCalledWith(req)
  },
)
