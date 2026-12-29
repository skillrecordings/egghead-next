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

test('every config redirect excludes only the closed hosts and retains prior conditions', () => {
  // Jest doesn't transform .mjs. Load the actual config with Node's ESM loader.
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      String.raw`
    import assert from 'node:assert/strict'
    import configure, {excludeClosedHosts} from './next.config.mjs'
    const config = configure('phase-production-build', {defaultConfig: {}})
    const rules = await config.redirects()
    const closed = ['beta\\.egghead\\.io', '.+\\.vercel\\.app'].map(value => ({type: 'host', value}))
    assert.ok(rules.some(rule => rule.source === '/api/v1/:all*'))
    assert.ok(rules.some(rule => rule.source === '/graphql'))
    for (const rule of rules) assert.deepEqual(rule.missing.slice(-2), closed, rule.source)
    const prior = {type: 'header', key: 'x-example'}
    assert.deepEqual(excludeClosedHosts({missing: [prior]}).missing, [prior, ...closed])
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
// The production name, the main branch and one build.
const vercelHosts = [
  'site-example.vercel.app',
  'site-git-main-example.vercel.app',
  'site-0a1b2c3d4-example.vercel.app',
]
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
])('only the closed hosts expand middleware coverage for %s', (path) => {
  for (const host of [beta, ...vercelHosts]) {
    expect(matches(host, path)).toBe(true)
  }
  for (const host of [
    'egghead.io',
    'vercel.app',
    'siteXvercel.app',
    'site.vercel.app.example',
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

// The pages our old emails link to, and what they ask for.
test.each([
  ['GET', '/unsubscribed'],
  ['HEAD', '/unsubscribed'],
  ['GET', '/unsubscribed?from=genai&cio_id=co_1'],
  ['GET', '/unsubscribed?from=genai&link=abc12345'],
  ['GET', '/confirmed?to=onboarding&cio_id='],
  ['HEAD', '/confirmed'],
  ['GET', '/workshop/invoice/ch_1AbC'],
  ['HEAD', '/workshop/invoice/ch_1AbC'],
  ['GET', '/workshop/invoice/py_1AbC?utm_source=test'],
  ['GET', '/workshop/claude-code/invoice/ch_1AbC'],
  ['HEAD', '/workshop/claude-code/invoice/py_1AbC'],
  ['GET', '/workshop/cursor/invoice/ch_1AbC'],
  ['HEAD', '/workshop/cursor/invoice/py_1AbC'],
  ['GET', '/_next/static/chunks/main-0a1b.js?dpl=dpl_x'],
  ['GET', '/_next/static/chunks/pages/%5Bpost%5D-0a1b.js'],
  ['GET', '/_next/static/css/0a1b.css'],
  ['GET', '/_next/static/build_ID-1/_buildManifest.js'],
  ['GET', '/api/cio-subscriber'],
  ['GET', '/api/users/current?minimal=true'],
  ['POST', '/api/cio/identify/co_1'],
  ['POST', '/api/cio/identify/a.b-c@example.com'],
])('%s %s is served on beta, for one person', async (method, path) => {
  const response = await middleware(request(beta, path, method))
  expect(response.headers.get('x-middleware-next')).toBe('1')
  expect(response.headers.get('x-robots-tag')).toBe('noindex')
  expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  expect(response.headers.has('location')).toBe(false)
  expect(response.headers.has('cache-control')).toBe(false)
  expect(getMiddlewareResponse).not.toHaveBeenCalled()
  expect(getCanonicalContentQueryRedirect).not.toHaveBeenCalled()
})

test.each([
  ['POST', '/unsubscribed'],
  ['PUT', '/confirmed'],
  ['POST', '/workshop/invoice/ch_1AbC'],
  ['POST', '/workshop/claude-code/invoice/ch_1AbC'],
  ['PUT', '/workshop/cursor/invoice/ch_1AbC'],
  ['OPTIONS', '/workshop/invoice/ch_1AbC'],
  ['DELETE', '/workshop/invoice/ch_1AbC'],
  ['POST', '/_next/static/chunks/main.js'],
  ['HEAD', '/api/cio-subscriber'],
  ['POST', '/api/cio-subscriber'],
  ['GET', '/api/cio-subscriber/x'],
  ['GET', '/api/cio-subscriber/'],
  ['GET', '/api/cio-subscriber%2Fx'],
  ['GET', '/api/%63io-subscriber'],
  ['GET', '//api/cio-subscriber'],
  ['GET', '/API/cio-subscriber'],
  ['POST', '/api/users/current'],
  ['OPTIONS', '/api/users/current'],
  ['GET', '/api/users/current/x'],
  ['GET', '/api/users/check-pro-status'],
  ['POST', '/api/users/membership-checkout'],
  ['GET', '/api/cio/identify/co_1'],
  ['PUT', '/api/cio/identify/co_1'],
  ['POST', '/api/cio/identify'],
  ['POST', '/api/cio/identify/'],
  ['POST', '/api/cio/identify/co_1/'],
  ['POST', '/api/cio/identify/co_1/x'],
  ['POST', '/api/cio/identify/co_1%2Fx'],
  ['POST', '/api/cio/identify/co_1%252Fx'],
  ['POST', '/api/cio/identify/..%2F..%2Fusers%2Fcurrent'],
  ['POST', '/api/cio/identify/%2e%2e/other'],
  ['POST', '/api/cio/identify/undefined'],
  ['POST', '/api/cio/other/co_1'],
  ['POST', '//api/cio/identify/co_1'],
  ['POST', '/api/cio/%69dentify/co_1'],
  ['GET', '/api/trpc/featureFlag.headerBanners'],
  ['GET', '/api/pricing'],
])('%s %s is still closed on beta', async (method, path) => {
  const response = await middleware(request(beta, path, method))
  expect(response.status).toBe(410)
  expect(response.headers.has('x-middleware-next')).toBe(false)
})

test.each([
  '/unsubscribed/x',
  '/unsubscribed%2Fx',
  '/%75nsubscribed',
  '/%2575nsubscribed',
  '//unsubscribed',
  '/Unsubscribed',
  '/unsubscribedx',
  '/confirm',
  '/confirmed/x',
  '/invoices',
  '/invoices/ch_1AbC',
  '/workshop',
  '/workshop/claude-code',
  '/workshop/invoice',
  '/workshop/invoice/',
  '/workshop/invoice/ch_',
  '/workshop/invoice/abc123',
  '/workshop/invoice/cs_1AbC',
  '/workshop/invoice/CH_1AbC',
  '/workshop/invoice/xch_1AbC',
  '/workshop/invoice/ch_1-AbC',
  '/workshop/invoice/ch_1AbC%0A',
  '/workshop/invoice/ch%5F1AbC',
  '/workshop/invoice/ch_1AbC/',
  '/workshop/invoice/ch_1AbC/x',
  '/workshop/invoice/ch_1AbC/ch_1AbC',
  '/workshop/invoice/ch_1AbC%2Fx',
  '/workshop/invoice//ch_1AbC',
  '/workshop//invoice/ch_1AbC',
  '//workshop/invoice/ch_1AbC',
  '/x/workshop/invoice/ch_1AbC',
  '/Workshop/invoice/ch_1AbC',
  '/workshop/%69nvoice/ch_1AbC',
  '/workshop/other/invoice/ch_1AbC',
  '/workshop/claude-code/cursor/invoice/ch_1AbC',
  '/workshop/cursor/ch_1AbC',
  '/_next/static',
  '/_next/static/',
  '/_next/static//a.js',
  '/_next/static/a%2Fb.js',
  '/_next/static/%252e%252e/a.js',
  '/_next/static/../image?url=x',
  '/_next/image?url=%2Fa.png&w=64&q=75',
  '/_next/data/build/other.json',
])('GET %s still goes to the main site from beta', async (path) => {
  const response = await middleware(request(beta, path))
  expect(response.status).toBe(307)
  expect(response.headers.get('location')).toMatch(/^https:\/\/egghead\.io\//)
})

test.each([
  '/unsubscribed',
  '/confirmed',
  '/workshop/invoice/ch_1AbC',
  '/api/cio-subscriber',
])('only beta needs an exception for %s', (path) =>
  expect(matches('egghead.io', path)).toBe(false),
)

describe.each(vercelHosts)('%s is closed, the mail pages too', (host) => {
  test.each([
    ['GET', '/'],
    ['HEAD', '/'],
    ['GET', '/q/react?type=lesson&x=a%2Bb'],
    ['GET', '/courses/a%20course?rc=123'],
    ['GET', '/pricing'],
    ['GET', '/favicon.ico'],
    ['GET', '/unsubscribed?from=genai&cio_id=co_1'],
    ['GET', '/confirmed'],
    ['GET', '/workshop/invoice/ch_1AbC'],
    ['GET', '/_next/static/chunks/main-0a1b.js'],
    ['GET', '//evil.example/x'],
  ])('%s %s goes to the main site', async (method, path) => {
    const req = request(host, path, method)
    const response = await middleware(req)
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(
      'https://egghead.io' + req.nextUrl.pathname + req.nextUrl.search,
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(getMiddlewareResponse).not.toHaveBeenCalled()
    expect(getCanonicalContentQueryRedirect).not.toHaveBeenCalled()
  })

  test.each([
    ['GET', '/api/users/current?minimal=true'],
    ['GET', '/api/cio-subscriber'],
    ['POST', '/api/cio/identify/co_1'],
    ['POST', '/api/trpc/user.current'],
    ['PUT', '/api/inngest'],
    ['GET', '/graphql'],
    ['GET', '/%61pi/v1/x'],
    ['POST', '/pricing'],
  ])('%s %s is gone', async (method, path) => {
    const response = await middleware(request(host, path, method))
    expect(response.status).toBe(410)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.has('location')).toBe(false)
    expect(response.headers.has('x-middleware-next')).toBe(false)
  })
})

test('a port or capitals in a Vercel address change nothing', async () => {
  for (const host of ['site-example.vercel.app:443', 'Site.Vercel.App']) {
    expect((await middleware(request(host, '/courses/x'))).status).toBe(307)
  }
})

test.each([
  'egghead.io',
  'betaXegghead.io',
  'beta.egghead.io.example',
  'site.vercel.app.example',
  'siteXvercel.app',
])('%s keeps the existing search pipeline', async (host) => {
  const req = request(host, '/q?type=podcast')
  await middleware(req)
  expect(getCanonicalContentQueryRedirect).toHaveBeenCalledWith(req)
  expect(getCanonicalSearchQueryRedirect).toHaveBeenCalledWith(req)
  expect(getMiddlewareResponse).toHaveBeenCalledWith(req)
})
